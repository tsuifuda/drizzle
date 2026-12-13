import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { planProtectedFieldsMigration } from "@tsuifuda/drizzle/migration";

test("plans added, removed and changed protection without inspecting row values", async () => {
  const asked = [];
  const calls = { contacts: { plainRows: 10, encryptedRows: 0 }, invoices: { plainRows: 2, encryptedRows: 5 },
    tickets: { plainRows: 0, encryptedRows: 4 } };
  const plan = await planProtectedFieldsMigration({
    previous: { invoices: ["address", "name"], tickets: ["owner"], users: ["name", "email"] },
    desired: { contacts: ["email"], invoices: ["name", "total"], users: ["email", "name"] },
    countRows: scope => { asked.push(scope.table); return calls[scope.table]; },
  });
  assert.deepEqual(asked, ["contacts", "invoices", "tickets"]);
  assert.equal(plan.mode, "dry-run");
  assert.equal(plan.totalRows, 21);
  const [contacts, invoices, tickets] = plan.changes;
  assert.deepEqual([contacts.kind, contacts.added, contacts.requiresAuthorizedDevice], ["encrypt", ["email"], false]);
  assert.deepEqual([invoices.kind, invoices.added, invoices.removed, invoices.affectedRows, invoices.requiresAuthorizedDevice],
    ["reconfigure", ["total"], ["address"], 7, true]);
  assert.deepEqual([tickets.kind, tickets.removed, tickets.requiresAuthorizedDevice], ["decrypt", ["owner"], true]);
  await assert.rejects(planProtectedFieldsMigration({
    previous: {}, desired: { contacts: ["email"] }, countRows: () => ({ plainRows: 0, encryptedRows: 3 }),
  }), /row counts/);
});

test("the CLI counts rows using read-only SQLite and will not apply changes", async () => {
  const dir = await mkdtemp(join(tmpdir(), "tsuifuda-plan-"));
  try {
    const filename = join(dir, "plan.sqlite"), config = join(dir, "plan.mjs");
    const db = new DatabaseSync(filename);
    db.exec(`CREATE TABLE contacts(id TEXT, envelope TEXT, payload TEXT);
      INSERT INTO contacts VALUES ('1',NULL,'never show this'),('2',NULL,'never show this');
      CREATE TABLE tickets(id TEXT, envelope TEXT, payload TEXT);
      INSERT INTO tickets VALUES ('1','encrypted','never show this'),('2',NULL,'never show this')`);
    db.close();
    await writeFile(config, `
      import { DatabaseSync } from "node:sqlite";
      export default {
        previous: { tickets: ["contact"] }, desired: { contacts: ["email"] },
        countRows({ table, kind }) {
          const db = new DatabaseSync(${JSON.stringify(filename)}, { readOnly: true });
          try {
            if (table === "contacts" && kind === "encrypt") {
              return { plainRows: db.prepare("SELECT COUNT(*) AS n FROM contacts WHERE envelope IS NULL").get().n, encryptedRows: 0 };
            }
            if (table === "tickets" && kind === "decrypt") {
              return { plainRows: 0, encryptedRows: db.prepare("SELECT COUNT(*) AS n FROM tickets WHERE envelope IS NOT NULL").get().n };
            }
            throw Error("unexpected table");
          } finally { db.close(); }
        },
      };
    `);
    const cli = fileURLToPath(new URL("../bin/tsuifuda-drizzle.mjs", import.meta.resolve("@tsuifuda/drizzle/migration")));
    const run = (...args) => execFileSync(process.execPath, [cli, "migration", "preview", "--config", config, ...args], { encoding: "utf8" });
    const json = run("--dry-run", "--json");
    assert.doesNotMatch(json, /never show this/);
    assert.equal(JSON.parse(json).totalRows, 3);
    const text = run();
    assert.match(text, /Encryption settings change preview \(read-only\)/);
    assert.match(text, /contacts — Encrypt existing plaintext: 2 row/);
    assert.match(text, /tickets — Remove encryption: 1 row/);
    assert.match(text, /Opening existing ciphertext requires an authorized device/);
    assert.equal(spawnSync(process.execPath, [cli, "migration", "preview", "--config", config, "--apply"]).status, 2);
    const untouched = new DatabaseSync(filename, { readOnly: true });
    assert.equal(untouched.prepare("SELECT COUNT(*) AS n FROM tickets WHERE envelope IS NOT NULL").get().n, 1);
    untouched.close();
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("adding an independently encrypted field does not require a device for existing rows", async () => {
  const { changes: [change] } = await planProtectedFieldsMigration({
    previous: { inquiries: ["name"] }, desired: { inquiries: ["name", "phone"] },
    countRows: () => ({ plainRows: 0, encryptedRows: 24 }),
  });
  assert.deepEqual(change.added, ["phone"]);
  assert.equal(change.requiresAuthorizedDevice, false);
});
