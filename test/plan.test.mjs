import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { planProtectedFieldsMigration } from "@tsuifuda/drizzle/migration";

const textFields = (...names) => Object.fromEntries(names.map(name => [name, { type: "text", nullable: true }]));

test("plans added, removed and changed protection without inspecting row values", async () => {
  const asked = [];
  const calls = { contacts: { plainRows: 10, encryptedRows: 0 }, invoices: { plainRows: 2, encryptedRows: 5 },
    tickets: { plainRows: 0, encryptedRows: 4 } };
  const plan = await planProtectedFieldsMigration({
    previous: { invoices: textFields("address", "name"), tickets: textFields("owner"), users: textFields("name", "email") },
    desired: { contacts: textFields("email"), invoices: textFields("name", "total"), users: textFields("email", "name") },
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
    previous: {}, desired: { contacts: {email:{type:"text",nullable:true}} }, countRows: () => ({ plainRows: 0, encryptedRows: 3 }),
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
        previous: { tickets: {contact:{type:"text",nullable:true}} }, desired: { contacts: {email:{type:"text",nullable:true}} },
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
    previous: { inquiries: textFields("name") }, desired: { inquiries: textFields("name", "phone") },
    countRows: () => ({ plainRows: 0, encryptedRows: 24 }),
  });
  assert.deepEqual(change.added, ["phone"]);
  assert.equal(change.requiresAuthorizedDevice, false);
});


test("the packaged CLI previews and backfills existing rows without rewriting or removing values", async () => {
  const dir = await mkdtemp(join(tmpdir(), "tsuifuda-backfill-"));
  try {
    const filename = join(dir, "example.sqlite"), config = join(dir, "config.mjs");
    const sqlite = new DatabaseSync(filename);
    sqlite.exec(`CREATE TABLE inquiries(id INTEGER PRIMARY KEY, name TEXT COLLATE NOCASE, protected_record_id TEXT UNIQUE, protected_details TEXT);
      INSERT INTO inquiries(id,name) VALUES (1,'private Alpha'), (2,'private Beta');
      CREATE TABLE unrelated(id INTEGER PRIMARY KEY, name TEXT); INSERT INTO unrelated VALUES (1,'unrelated');`);
    const cli = fileURLToPath(new URL("../bin/tsuifuda-drizzle.mjs", import.meta.resolve("@tsuifuda/drizzle/migration")));
    const sdk = import.meta.resolve("@tsuifuda/sdk/threshold");
    const { createThresholdShare, combineThresholdPublicShares } = await import(sdk);
    const one = createThresholdShare(), two = createThresholdShare();
    const publicKey = combineThresholdPublicShares(one.publicShare, two.publicShare);
    await writeFile(config, `
      import { DatabaseSync } from "node:sqlite";
      import { protectedColumns } from ${JSON.stringify(import.meta.resolve("@tsuifuda/drizzle"))};
      import { sqliteTable, text, integer } from ${JSON.stringify(import.meta.resolve("drizzle-orm/sqlite-core"))};
      import { drizzle } from ${JSON.stringify(import.meta.resolve("drizzle-orm/sqlite-proxy"))};
      const applying = process.argv.includes("--apply");
      const sqlite = new DatabaseSync(${JSON.stringify(filename)}, { readOnly: !applying });
      const storage = protectedColumns();
      const inquiries = sqliteTable("inquiries", {
        id: integer().primaryKey(), name: text(), ...storage,
        ...(process.env.BACKFILL_PLAIN_DESTINATION ? { protectedDetails: text("protected_details") } : {}),
      });
      const db = drizzle(async (sql, params, method) => {
        const statement = sqlite.prepare(sql);
        if (method === "run") { statement.run(...params); return { rows: [] }; }
        return { rows: statement.all(...params).map(row => Object.values(row)) };
      });
      let changed = false, registrations = 0;
      const many = process.env.BACKFILL_FIXTURE_MANY ? Array.from({ length: 100 }, (_, i) =>
        "legacy_" + String(i).padStart(3, "0")) : [];
      export default {
        db, schema: { inquiries, ...Object.fromEntries(many.map(name => [name, sqliteTable(name, {
          id: integer().primaryKey(), name: text(), ...protectedColumns({ nullable: true }),
        })])) },
        fields: { inquiries: ["name"] },
        protection: { inquiries: { name: {type: process.env.BACKFILL_WRONG_TYPE ? "integer" : "text", nullable:true} },
          ...Object.fromEntries(many.map(name => [name, {name:{type:"text",nullable:true}}])) },
        close: () => sqlite.close(),
        registry: {
          configuration: async () => ({ vaultId: "example", publicKey: ${JSON.stringify(publicKey)} }),
          register: async () => {
            if (process.env.BACKFILL_FIXTURE_CHANGE && !changed) {
              sqlite.exec("UPDATE inquiries SET name='private ALPHA' WHERE id=1");
              changed = true;
            }
            return !process.env.BACKFILL_FIXTURE_STOP || ++registrations === 1;
          },
        },
      };
    `);
    const run = (command, flags = [], env = {}, only = true) => spawnSync(process.execPath,
      [cli, "migration", command, "--config", config, ...(only ? ["--table", "inquiries"] : []), "--json", ...flags],
      { encoding: "utf8", env: { ...process.env, ...env } });
    const get = id => sqlite.prepare("SELECT * FROM inquiries WHERE id=?").get(id);
    assert.equal(run("encrypt").status, 2);
    const preview = run("preview");
    assert.equal(preview.status, 0, preview.stderr);
    assert.deepEqual(JSON.parse(preview.stdout), { table: "inquiries", fields: ["name"], pending: 2, incomplete: 0, invalidPlaintext: 0 });
    assert.equal(get(1).protected_details, null);
    const draft = run("draft-protection", [], {}, false);
    // Draft generation takes only --config; use the actual CLI without report flags.
    const generate = spawnSync(process.execPath, [cli, "migration", "draft-protection", "--config", config], { encoding: "utf8" });
    assert.equal(draft.status, 2);
    assert.equal(generate.status, 0, generate.stderr);
    assert.deepEqual(JSON.parse(generate.stdout), { inquiries: { name:{ type:"text",nullable:true } } });
    const wrongType = run("preview", [], { BACKFILL_WRONG_TYPE: "yes" });
    assert.equal(wrongType.status, 1);
    assert.deepEqual(JSON.parse(wrongType.stdout).mismatches, [
      { field:"name", expected:{type:"integer",nullable:true}, actual:{type:"text",nullable:true} },
    ]);
    assert.equal(run("encrypt", ["--apply"], { BACKFILL_WRONG_TYPE: "yes" }).status, 1);
    assert.equal(get(1).protected_details, null);
    const plain = run("preview", [], { BACKFILL_PLAIN_DESTINATION: "yes" });
    assert.equal(plain.status, 1);
    assert.equal(JSON.parse(plain.stdout).reason, "invalid-storage");
    const prohibited = run("encrypt", ["--apply"], { BACKFILL_PLAIN_DESTINATION: "yes" });
    assert.equal(prohibited.status, 1);
    assert.equal(JSON.parse(prohibited.stdout).migrated, 0);
    assert.equal(get(1).protected_details, null);
    sqlite.exec("INSERT INTO inquiries (id,name) VALUES (3,X'00')");
    assert.equal(JSON.parse(run("preview").stdout).invalidPlaintext, 1);
    assert.equal(run("encrypt", ["--apply"]).status, 1);
    assert.equal(get(1).protected_details, null);
    sqlite.exec("DELETE FROM inquiries WHERE id=3");
    const changed = run("encrypt", ["--apply", "--batch-size", "1"], { BACKFILL_FIXTURE_CHANGE: "yes" });
    assert.equal(changed.status, 1);
    assert.equal(JSON.parse(changed.stdout).reason, "changed");
    assert.equal(get(1).protected_details, null);
    const applied = run("encrypt", ["--apply", "--batch-size", "1"]);
    assert.equal(applied.status, 0, applied.stderr || applied.stdout);
    assert.deepEqual(JSON.parse(applied.stdout), { table: "inquiries", state: "done", migrated: 2, skipped: 0, pending: 0 });
    const row = get(1);
    const { openProtectedFields } = await import("@tsuifuda/drizzle/browser");
    const { openThresholdRecord, makeThresholdContribution } = await import(sdk);
    const session = { open: (key, id, envelope) => openThresholdRecord(key, id, envelope, one.secret,
      makeThresholdContribution(two.secret, envelope.enc)) };
    assert.deepEqual(await openProtectedFields(session, { publicKey, recordId: row.protected_record_id,
      envelope: JSON.parse(row.protected_details) }, ["name"]), { name: "private ALPHA" });
    assert.equal(row.name, "private ALPHA");
    assert.doesNotMatch(preview.stdout + changed.stdout + applied.stdout, /private/);
    const rerun = run("encrypt", ["--apply"]);
    assert.equal(rerun.status, 0);
    assert.equal(JSON.parse(rerun.stdout).migrated, 0);
    assert.deepEqual(get(1), row);
    assert.equal(sqlite.prepare("SELECT name FROM unrelated").get().name, "unrelated");
    for (let i = 0; i < 100; i++) {
      const name = "legacy_" + String(i).padStart(3, "0");
      sqlite.exec(`CREATE TABLE ${name}(id INTEGER PRIMARY KEY, name TEXT, protected_record_id TEXT, protected_details TEXT);
        INSERT INTO ${name}(id,name) VALUES (1,'private example');`);
    }
    const testMany = (cmd, flags, extra = {}) => run(cmd, flags, { BACKFILL_FIXTURE_MANY: "yes", ...extra }, false);
    sqlite.exec("ALTER TABLE legacy_099 DROP COLUMN protected_details");
    const failed = testMany("encrypt", ["--apply"]);
    assert.equal(failed.status, 1, failed.stderr);
    assert.deepEqual(JSON.parse(failed.stdout).problems, [{ table: "legacy_099", reason: "storage-schema-mismatch" }]);
    assert.equal(sqlite.prepare("SELECT protected_record_id FROM legacy_000").get().protected_record_id, null);
    sqlite.exec("ALTER TABLE legacy_099 ADD COLUMN protected_details TEXT");
    const allPreview = testMany("preview", []);
    assert.equal(allPreview.status, 0, allPreview.stderr);
    assert.equal(JSON.parse(allPreview.stdout).pending, 100);
    assert.equal(JSON.parse(allPreview.stdout).tables.length, 101);
    const stopped = testMany("encrypt", ["--apply"], { BACKFILL_FIXTURE_STOP: "yes" });
    assert.equal(stopped.status, 1, stopped.stderr);
    assert.equal(JSON.parse(stopped.stdout).migrated, 1);
    assert.equal(JSON.parse(stopped.stdout).notStarted.length, 98);
    const firstCiphertext = sqlite.prepare("SELECT protected_details FROM legacy_000").get().protected_details;
    const bulk = testMany("encrypt", ["--apply"]);
    assert.equal(bulk.status, 0, bulk.stderr || bulk.stdout);
    assert.equal(JSON.parse(bulk.stdout).migrated, 99);
    assert.equal(JSON.parse(bulk.stdout).tables.length, 101);
    assert.equal(sqlite.prepare("SELECT protected_details FROM legacy_000").get().protected_details, firstCiphertext);
    assert.equal(testMany("preview", []).status, 0);
    assert.equal(JSON.parse(testMany("preview", []).stdout).pending, 0);
    assert.equal(sqlite.prepare("SELECT name FROM unrelated").get().name, "unrelated");

    const clean = run("verify", ["--batch-size", "1"]);
    assert.equal(clean.status, 0, clean.stderr);
    assert.deepEqual(JSON.parse(clean.stdout), { state:"ready", tables:[
      {table:"inquiries", notNull:false, rows:2, pending:0, incomplete:0, malformed:0, legacyRows:0},
    ] });
    assert.equal(run("verify", ["--require-not-null"]).status, 1);
    assert.equal(run("verify", ["--apply"]).status, 2);
    sqlite.exec(`INSERT INTO inquiries VALUES (3,'private pending',NULL,NULL),
      (4,'private incomplete','incomplete-id',NULL),(5,'private malformed','bad-id','{"not":"ciphertext"}');`);
    const anomalies = run("verify", ["--batch-size", "2"]);
    assert.equal(anomalies.status, 1, anomalies.stderr);
    assert.deepEqual(JSON.parse(anomalies.stdout), { state:"blocked", tables:[
      {table:"inquiries", notNull:false, rows:5, pending:1, incomplete:1, malformed:1, legacyRows:0},
    ] });
    assert.doesNotMatch(anomalies.stdout + anomalies.stderr, /private|incomplete-id|bad-id/);
    sqlite.exec(`DELETE FROM inquiries WHERE id >= 3;
      ALTER TABLE inquiries RENAME TO stage;
      CREATE TABLE inquiries(id INTEGER PRIMARY KEY, name TEXT, protected_record_id TEXT NOT NULL UNIQUE, protected_details TEXT NOT NULL);
      INSERT INTO inquiries SELECT * FROM stage; DROP TABLE stage;`);
    assert.equal(run("verify", ["--require-not-null"]).status, 0);
    assert.deepEqual(get(1), row);
    sqlite.exec("ALTER TABLE inquiries DROP COLUMN protected_details");
    sqlite.exec("ALTER TABLE inquiries ADD COLUMN protected_details TEXT NOT NULL DEFAULT '{}'");
    const mismatch = run("preview");
    assert.equal(mismatch.status, 1);
    assert.equal(JSON.parse(mismatch.stdout).reason, "storage-schema-mismatch");
    sqlite.close();
  } finally { await rm(dir, { recursive: true, force: true }); }
});
