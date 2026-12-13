import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { eq } from "drizzle-orm";
import { sqliteTable, text } from "drizzle-orm/sqlite-core";
import { drizzle } from "drizzle-orm/sqlite-proxy";
import { createProtectedFieldsWriter, createProtectedStore, protectedColumns, protectedFieldsColumn } from "@tsuifuda/drizzle";
import { defineProtectedFields, defineProtection } from "@tsuifuda/drizzle/fields";
import { openProtectedFields } from "@tsuifuda/drizzle/browser";
import { combineThresholdPublicShares, createThresholdShare, makeThresholdContribution, openThresholdRecord } from "@tsuifuda/sdk/threshold";

test("a consumer saves and opens selected Drizzle fields with the npm SDK", async () => {
  const device = createThresholdShare(), service = createThresholdShare();
  const publicKey = combineThresholdPublicShares(device.publicShare, service.publicShare);
  const fields = defineProtectedFields("customer", "contact");
  const table = sqliteTable("inquiries", { id: text().primaryKey(), status: text().notNull(),
    details: protectedFieldsColumn().notNull() });
  const bindings = new Map();
  const write = createProtectedFieldsWriter({ fields, registry: {
    configuration: async () => ({ vaultId: "fixture-vault", publicKey }),
    register: async binding => {
      assert.deepEqual(Object.keys(binding).sort(), ["enc", "recordId", "vaultId"]);
      assert.equal(binding.vaultId, "fixture-vault");
      if (bindings.has(binding.recordId)) return false;
      bindings.set(binding.recordId, binding.enc);
      return true;
    },
  } });
  const sqlite = new DatabaseSync(":memory:");
  try {
    sqlite.exec("CREATE TABLE inquiries (id TEXT PRIMARY KEY, status TEXT NOT NULL, details TEXT NOT NULL)");
    const db = drizzle(async (sql, params, method) => {
      const statement = sqlite.prepare(sql);
      if (method === "run") { statement.run(...params); return { rows: [] }; }
      return { rows: statement.all(...params).map(row => Object.values(row)) };
    });
    const values = { customer: "Fictional person", contact: "fiction@example.invalid" };
    const id = "example-1";
    const sealed = await write(id, values);
    await db.insert(table).values({ id, status: "new", details: sealed });
    assert.doesNotMatch(sqlite.prepare("SELECT details FROM inquiries").get().details, /Fictional|example\.invalid/);
    assert.deepEqual(await db.select({ id: table.id, status: table.status }).from(table).where(eq(table.status, "new")), [{ id, status: "new" }]);
    const [row] = await db.select().from(table).where(eq(table.id, id));
    const session = { open: (publicKey, recordId, envelope) => {
      assert.equal(bindings.get(recordId), envelope.enc);
      return openThresholdRecord(publicKey, recordId, envelope, device.secret, makeThresholdContribution(service.secret, envelope.enc));
    } };
    assert.deepEqual(await openProtectedFields(session, { publicKey, recordId: row.id, envelope: row.details }, fields), values);
    await assert.rejects(write(id, values), /register/);
  } finally { sqlite.close(); }
});

test("a single configuration drives inserts and rejects omissions before SQL or registration", async () => {
  const inquiries = sqliteTable("inquiries", { id: text().primaryKey(), status: text().notNull(), ...protectedColumns() });
  const customers = sqliteTable("customers", { id: text().primaryKey(), ...protectedColumns() });
  const notes = sqliteTable("notes", { id: text().primaryKey() });
  const schema = { inquiries, customers, notes };
  const spec = defineProtection({ inquiries: ["name", "contact"], customers: ["address"] });
  assert.ok(Object.isFrozen(spec.inquiries));
  const service = createThresholdShare(), device = createThresholdShare();
  const publicKey = combineThresholdPublicShares(device.publicShare, service.publicShare);
  const entries = new Map();
  const registry = { configuration: async () => ({ vaultId: "sample", publicKey }),
    register: async ({ recordId, enc }) => { entries.set(recordId, enc); return true; } };
  const raw = new DatabaseSync(":memory:");
  try {
    raw.exec(`CREATE TABLE inquiries(id TEXT PRIMARY KEY, status TEXT NOT NULL, protected_record_id TEXT NOT NULL UNIQUE, protected_details TEXT NOT NULL);
      CREATE TABLE customers(id TEXT PRIMARY KEY, protected_record_id TEXT NOT NULL UNIQUE, protected_details TEXT NOT NULL)`);
    const db = drizzle(async (sql, params, method) => {
      const statement = raw.prepare(sql);
      if (method === "run") { statement.run(...params); return { rows: [] }; }
      return { rows: statement.all(...params).map(row => Object.values(row)) };
    });
    const opts = { db, schema, protection: spec, registry };
    assert.throws(() => createProtectedStore({ ...opts, protection: { inquiries: ["name"] } }), /missing/);
    assert.throws(() => createProtectedStore({ ...opts, protection: { ...spec, typos: ["name"] } }), /not found/);
    const plain = sqliteTable("inquiries", { id: text().primaryKey(), oldName: text("name"), ...protectedColumns() });
    assert.throws(() => createProtectedStore({ ...opts, schema: { inquiries: plain, customers } }), /does not match/);
    const store = createProtectedStore(opts);
    await assert.rejects(store.save(inquiries, { id: "bad", status: "new", name: "wrong spelling", contat: "not saved" }), /Unknown/);
    await assert.rejects(store.save(inquiries, { id: "bad", status: "new", name: "missing contact" }), /match/);
    await assert.rejects(store.save(inquiries, { id: "bad", status: "new", name: "bad", contact: "bad", protectedDetails: {} }), /Invalid/);
    await assert.rejects(store.save(notes, { id: "bad" }), /not configured/);
    assert.equal(entries.size, 0);
    assert.equal(raw.prepare("SELECT COUNT(*) AS n FROM inquiries").get().n, 0);
    const a = { id: "sample", status: "new", name: "Fictional name", contact: "mock@example.invalid" };
    const b = { id: "sample", address: "Fictional address" };
    const first = await store.save(inquiries, a), second = await store.save(customers, b);
    assert.notEqual(first.recordId, second.recordId);
    assert.equal(entries.size, 2);
    assert.doesNotMatch(raw.prepare("SELECT protected_details FROM inquiries").get().protected_details, /Fictional|example\.invalid/);
    assert.deepEqual(await db.select({ status: inquiries.status }).from(inquiries), [{ status: "new" }]);
    const [row] = await db.select().from(inquiries);
    assert.equal(row.protectedRecordId, first.recordId);
    const session = { open: (key, id, envelope) =>
      openThresholdRecord(key, id, envelope, device.secret, makeThresholdContribution(service.secret, envelope.enc)) };
    assert.deepEqual(await openProtectedFields(session, { publicKey, recordId: row.protectedRecordId, envelope: row.protectedDetails },
      spec.inquiries), { name: a.name, contact: a.contact });
  } finally { raw.close(); }
});

test("legacy mirroring keeps NOT NULL columns working and never overwrites an intervening edit", async () => {
  const inquiries = sqliteTable("inquiries", { id: text().primaryKey(), name: text().notNull(), contact: text().notNull(),
    status: text().notNull(), ...protectedColumns({ nullable: true }) });
  const schema = { inquiries };
  const raw = new DatabaseSync(":memory:");
  try {
    raw.exec(`CREATE TABLE inquiries(id TEXT PRIMARY KEY, name TEXT NOT NULL, contact TEXT NOT NULL,
      status TEXT NOT NULL, protected_record_id TEXT UNIQUE, protected_details TEXT);
      INSERT INTO inquiries VALUES ('old', 'Legacy Person', 'before@example.invalid', 'new', NULL, NULL);`);
    const db = drizzle(async (sql, params, method) => {
      const statement = raw.prepare(sql);
      if (method === "run") { statement.run(...params); return { rows: [] }; }
      return { rows: statement.all(...params).map(row => Object.values(row)) };
    });
    const left = createThresholdShare(), right = createThresholdShare();
    const publicKey = combineThresholdPublicShares(left.publicShare, right.publicShare);
    let duringWrite;
    let reject = false;
    const registry = { configuration: async () => ({ vaultId: "example", publicKey }),
      register: async () => { duringWrite?.(); return !reject; } };
    assert.throws(() => createProtectedStore({ db, schema, registry,
      protection: defineProtection({ inquiries: ["name", "contact"] }) }), /does not match/);
    assert.throws(() => defineProtection({ inquiries: ["name"] }, { mirrorLegacyPlaintext: ["other"] }), /migration table/);
    const protection = defineProtection({ inquiries: ["name", "contact"] }, { mirrorLegacyPlaintext: ["inquiries"] });
    const store = createProtectedStore({ db, schema, protection, registry });
    const row = id => raw.prepare("SELECT * FROM inquiries WHERE id=?").get(id);
    const open = record => {
      const envelope = JSON.parse(record.protected_details);
      return openThresholdRecord(publicKey, record.protected_record_id, envelope, left.secret,
        makeThresholdContribution(right.secret, envelope.enc)).then(JSON.parse);
    };
    reject = true;
    await assert.rejects(store.update(inquiries, "old", { contact: "not-written@example.invalid" }), /register/);
    assert.equal(row("old").contact, "before@example.invalid");
    assert.equal(row("old").protected_details, null);
    reject = false;
    const created = { id: "new", name: "Example Person", contact: "new@example.invalid", status: "new" };
    const saved = await store.save(inquiries, created);
    assert.equal(row("new").protected_record_id, saved.recordId);
    assert.equal(row("new").name, created.name);
    assert.deepEqual(await open(row("new")), { name: created.name, contact: created.contact });
    const updated = await store.update(inquiries, "old", { contact: "after@example.invalid" });
    assert.equal(updated.status, "updated");
    assert.equal(row("old").contact, "after@example.invalid");
    assert.deepEqual(await open(row("old")), { name: "Legacy Person", contact: "after@example.invalid" });
    await store.update(inquiries, "old", { status: "closed" });
    assert.equal(row("old").protected_record_id, updated.recordId);
    assert.equal(row("old").status, "closed");

    duringWrite = () => raw.prepare("UPDATE inquiries SET name=? WHERE id='old'").run("Intervening Person");
    assert.deepEqual(await store.update(inquiries, "old", { contact: "should-not-write@example.invalid" }), { status: "conflict" });
    assert.equal(row("old").name, "Intervening Person");
    assert.equal(row("old").contact, "after@example.invalid");
    assert.equal(row("old").protected_record_id, updated.recordId);
  } finally { raw.close(); }
});
