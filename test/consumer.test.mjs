import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { eq } from "drizzle-orm";
import { integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { drizzle } from "drizzle-orm/sqlite-proxy";
import { createProtectedFieldsWriter, createProtectedPayloadWriter, createProtectedStore, protectedColumns, protectedFieldsColumn } from "@tsuifuda/drizzle";
import { defineProtectedFields, defineProtection } from "@tsuifuda/drizzle/fields";
import { compareMigrationRows, createProtectedRowReader, openProtectedFields } from "@tsuifuda/drizzle/browser";
import { combineThresholdPublicShares, createThresholdShare, makeThresholdContribution, openThresholdRecord } from "@tsuifuda/sdk/threshold";

const textFields = (...names) => Object.fromEntries(names.map(name => [name, { type: "text", nullable: false }]));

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
    const reader = createProtectedRowReader(fields, { envelope: "details", recordId: "id" });
    assert.deepEqual(await reader.open(session, row, publicKey), values);
    await assert.rejects(write(id, values), /register/);
  } finally { sqlite.close(); }
});

test("a single configuration drives inserts and rejects omissions before SQL or registration", async () => {
  const inquiries = sqliteTable("inquiries", { id: text().primaryKey(), status: text().notNull(), ...protectedColumns() });
  const customers = sqliteTable("customers", { id: text().primaryKey(), ...protectedColumns() });
  const notes = sqliteTable("notes", { id: text().primaryKey() });
  const schema = { inquiries, customers, notes };
  const spec = defineProtection({ inquiries: textFields("name", "contact"), customers: textFields("address") });
  assert.ok(Object.isFrozen(spec.inquiries));
  const service = createThresholdShare(), device = createThresholdShare();
  const publicKey = combineThresholdPublicShares(device.publicShare, service.publicShare);
  const entries = new Map();
  const registry = { configuration: async () => ({ vaultId: "sample", publicKey }),
    register: async ({ recordId, enc }) => { entries.set(recordId, enc); return true; } };
  const raw = new DatabaseSync(":memory:");
  try {
    assert.equal(inquiries.protectedDetails.notNull, false);
    assert.equal(inquiries.protectedRecordId.notNull, false);
    assert.equal(sqliteTable("strict", protectedColumns({ nullable: false })).protectedDetails.notNull, true);
    // The normal store can write encrypted-only rows even when migration storage is nullable.
    raw.exec(`CREATE TABLE inquiries(id TEXT PRIMARY KEY, status TEXT NOT NULL, protected_record_id TEXT UNIQUE, protected_details TEXT);
      CREATE TABLE customers(id TEXT PRIMARY KEY, protected_record_id TEXT NOT NULL UNIQUE, protected_details TEXT NOT NULL)`);
    const db = drizzle(async (sql, params, method) => {
      const statement = raw.prepare(sql);
      if (method === "run") { statement.run(...params); return { rows: [] }; }
      return { rows: statement.all(...params).map(row => Object.values(row)) };
    });
    const opts = { db, schema, protection: spec, registry };
    assert.throws(() => createProtectedStore({ ...opts, protection: { inquiries: textFields("name") } }), /missing/);
    assert.throws(() => createProtectedStore({ ...opts, protection: { ...spec, typos: textFields("name") } }), /not found/);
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
    assert.equal(entries.size, 3);
    assert.doesNotMatch(raw.prepare("SELECT protected_details FROM inquiries").get().protected_details, /Fictional|example\.invalid/);
    assert.deepEqual(await db.select({ status: inquiries.status }).from(inquiries), [{ status: "new" }]);
    const [row] = await db.select().from(inquiries);
    assert.equal(row.protectedRecordId, first.recordId);
    const session = { open: (key, id, envelope) =>
      openThresholdRecord(key, id, envelope, device.secret, makeThresholdContribution(service.secret, envelope.enc)) };
    const reader = createProtectedRowReader(Object.keys(spec.inquiries));
    assert.deepEqual(await reader.open(session, { ...row, publicKey }), { name: a.name, contact: a.contact });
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
      protection: defineProtection({ inquiries: textFields("name", "contact") }) }), /does not match/);
    assert.throws(() => defineProtection({ inquiries: textFields("name") }, { mirrorLegacyPlaintext: ["other"] }), /migration table/);
    const protection = defineProtection({ inquiries: textFields("name", "contact") }, { mirrorLegacyPlaintext: ["inquiries"] });
    const store = createProtectedStore({ db, schema, protection, registry });
    const row = id => raw.prepare("SELECT * FROM inquiries WHERE id=?").get(id);
    const session = { open: (key, id, envelope) =>
      openThresholdRecord(key, id, envelope, left.secret, makeThresholdContribution(right.secret, envelope.enc)) };
    const open = record => openProtectedFields(session, { publicKey, recordId: record.protected_record_id,
      envelope: JSON.parse(record.protected_details) }, Object.keys(protection.inquiries));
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

test("adding a field preserves both old layouts and opens only the requested ciphertext", async () => {
  const inquiries = sqliteTable("inquiries", { id: text().primaryKey(), ...protectedColumns() });
  const raw = new DatabaseSync(":memory:");
  try {
    raw.exec("CREATE TABLE inquiries(id TEXT PRIMARY KEY, protected_record_id TEXT NOT NULL UNIQUE, protected_details TEXT NOT NULL)");
    const db = drizzle(async (sql, params, method) => {
      const statement = raw.prepare(sql);
      if (method === "run") { statement.run(...params); return { rows: [] }; }
      return { rows: statement.all(...params).map(row => Object.values(row)) };
    });
    const left = createThresholdShare(), right = createThresholdShare();
    const publicKey = combineThresholdPublicShares(left.publicShare, right.publicShare);
    const registered = new Map();
    let duringRegister;
    const registry = { configuration: async () => ({ vaultId: "example", publicKey }),
      register: async ({ recordId, enc }) => { registered.set(recordId, enc); duringRegister?.(); return true; } };
    const names = ["name", "contact"];
    const values = { name: "Sample Person", contact: "sample@example.invalid" };
    const grouped = await createProtectedFieldsWriter({ fields: names, registry })("legacy-id", values);
    await db.insert(inquiries).values({ id: "legacy", protectedRecordId: "legacy-id", protectedDetails: grouped });
    const schema = { inquiries }, base = createProtectedStore({ db, schema, registry, protection: { inquiries: textFields(...names) } });
    await base.save(inquiries, { id: "fields", ...values });
    const current = id => raw.prepare("SELECT * FROM inquiries WHERE id = ?").get(id);
    const parsed = id => JSON.parse(current(id).protected_details);
    const before = parsed("fields");
    const store = createProtectedStore({ db, schema, registry, protection: { inquiries: textFields(...names, "phone") } });
    const opened = [];
    const session = { open: (key, id, envelope) => {
      assert.equal(registered.get(id), envelope.enc);
      opened.push(id);
      return openThresholdRecord(key, id, envelope, left.secret, makeThresholdContribution(right.secret, envelope.enc));
    } };
    const sealed = id => ({ publicKey, recordId: current(id).protected_record_id, envelope: parsed(id) });
    assert.deepEqual(await openProtectedFields(session, sealed("legacy"), names), values);
    await assert.rejects(openProtectedFields(session, sealed("fields"), ["phone"]), /not available/);
    for (const id of ["legacy", "fields"]) {
      const count = registered.size;
      const previousId = current(id).protected_record_id;
      assert.deepEqual(await store.update(inquiries, id, { phone: "000-000-0000" }), { status: "updated", recordId: previousId });
      assert.equal(registered.size, count + 1);
      opened.length = 0;
      assert.deepEqual(await openProtectedFields(session, sealed(id), ["phone"]), { phone: "000-000-0000" });
      assert.deepEqual(opened, [parsed(id).fields.phone.recordId]);
      assert.deepEqual(await openProtectedFields(session, sealed(id), [...names, "phone"]), { ...values, phone: "000-000-0000" });
    }
    assert.deepEqual(parsed("legacy").legacy, grouped);
    assert.deepEqual(parsed("fields").fields.name, before.fields.name);
    assert.deepEqual(parsed("fields").fields.contact, before.fields.contact);
    const wrongField = { ...sealed("fields"), envelope: { ...parsed("fields"), fields: { phone: parsed("fields").fields.name } } };
    await assert.rejects(openProtectedFields(session, wrongField, ["phone"]), /field identity/);
    const wrongRow = { ...sealed("fields"), recordId: "other-row" };
    await assert.rejects(openProtectedFields(session, wrongRow, ["phone"]), /field identity/);

    const concurrent = await createProtectedPayloadWriter({ fields: ["phone"], registry })(sealed("fields").recordId, { phone: "concurrent" });
    const concurrentPayload = { ...parsed("fields"), fields: { ...parsed("fields").fields, ...concurrent.fields } };
    duringRegister = () => raw.prepare("UPDATE inquiries SET protected_details = ? WHERE id = 'fields'").run(JSON.stringify(concurrentPayload));
    assert.deepEqual(await store.update(inquiries, "fields", { phone: "lost update" }), { status: "conflict" });
    assert.deepEqual(await openProtectedFields(session, sealed("fields"), ["phone"]), { phone: "concurrent" });
  } finally { raw.close(); }
});


test("composite keys and typed values work through backfill, save, update, and open", async () => {
  const inquiries = sqliteTable("inquiries", {
    tenant: text().notNull(), number: integer().notNull(), note: text(), priority: integer(),
    optedIn: integer("opted_in", { mode: "boolean" }), ...protectedColumns({ nullable: true }),
  }, t => [primaryKey({ columns: [t.tenant, t.number] })]);
  const raw = new DatabaseSync(":memory:");
  try {
    raw.exec(`CREATE TABLE inquiries (tenant TEXT NOT NULL, number INTEGER NOT NULL, note TEXT, priority INTEGER, opted_in INTEGER,
      protected_record_id TEXT, protected_details TEXT, PRIMARY KEY (tenant,number));
      INSERT INTO inquiries (tenant,number,note,priority,opted_in) VALUES ('A',1,'',42,0),('B',1,NULL,NULL,NULL),('B',2,'123',123,2);`);
    const db = drizzle(async (sql, params, method) => {
      const statement = raw.prepare(sql);
      if (method === "run") { statement.run(...params); return { rows: [] }; }
      return { rows: statement.all(...params).map(row => Object.values(row)) };
    });
    const { createMigrationVerifier, createPlaintextMigration } = await import("@tsuifuda/drizzle/migration");
    const left = createThresholdShare(), right = createThresholdShare();
    const publicKey = combineThresholdPublicShares(left.publicShare, right.publicShare);
    const registered = new Map();
    const registry = { configuration: async () => ({ vaultId: "sample", publicKey }),
      register: async ({ recordId, enc }) => { registered.set(recordId, enc); return true; } };
    const protection = defineProtection({ inquiries: { note:{type:"text",nullable:true,default:""}, priority:{type:"integer",nullable:true,default:0}, optedIn:{type:"boolean",nullable:true} } }, { mirrorLegacyPlaintext: ["inquiries"] });
    const options = { db, schema: { inquiries }, registry, protection };
    const migration = createPlaintextMigration({ ...options, table: "inquiries" });
    const preflight = await migration.preview();
    assert.equal(preflight.invalidPlaintext, 1);
    assert.deepEqual(preflight.invalidFields, ["optedIn"]);
    assert.deepEqual(preflight.warnings, [
      {field: "priority", type:"integer", rows: 2}, {field: "optedIn", type:"boolean", rows: 2},
    ]);
    assert.equal((await migration.runBatch()).state, "blocked");
    assert.equal(registered.size, 0);
    const typedStore = createProtectedStore(options);
    await assert.rejects(typedStore.update(inquiries, { tenant:"B", number:2 }, { note:"new" }), /Unsupported existing/);
    assert.equal(registered.size, 0);
    raw.exec("UPDATE inquiries SET opted_in=1 WHERE tenant='B' AND number=2");
    const baseline = await db.select({ tenant:inquiries.tenant, number:inquiries.number, note:inquiries.note,
      priority:inquiries.priority, optedIn:inquiries.optedIn }).from(inquiries);
    assert.equal((await migration.preview()).invalidPlaintext, 0);
    assert.deepEqual(await migration.runBatch(), { state: "done", migrated: 3, skipped: 0 });
    assert.equal(registered.size, 6); // No registration for the all-NULL row.
    const verifier = createMigrationVerifier({ db, schema: { inquiries }, protection, table: "inquiries" });
    assert.deepEqual(await verifier.inspect(), { table:"inquiries", notNull:false });
    let cursor = null;
    const scanned = [];
    do {
      const batch = await verifier.runBatch({ cursor, limit:1 });
      assert.equal(batch.pending + batch.incomplete + batch.malformed, 0);
      if (batch.cursor) scanned.push(batch.cursor);
      cursor = batch.cursor;
    } while (cursor);
    assert.deepEqual(scanned, [{tenant:"A",number:1}, {tenant:"B",number:1}, {tenant:"B",number:2}]);
    const session = { open: (key, id, envelope) => {
      assert.equal(registered.get(id), envelope.enc);
      return openThresholdRecord(key, id, envelope, left.secret, makeThresholdContribution(right.secret, envelope.enc));
    } };
    const open = (tenant, number) => {
      const row = raw.prepare("SELECT * FROM inquiries WHERE tenant=? AND number=?").get(tenant, number);
      return openProtectedFields(session, { publicKey, recordId: row.protected_record_id,
        envelope: JSON.parse(row.protected_details) }, Object.keys(protection.inquiries));
    };
    assert.deepEqual(await open("A", 1), { note: "", priority: 42, optedIn: false });
    assert.deepEqual(await open("B", 1), { note: null, priority: null, optedIn: null });
    assert.deepEqual(await open("B", 2), { note: "123", priority: 123, optedIn: true });
    const rows = await db.select().from(inquiries);
    const configuration = { before:baseline, after:[...rows].reverse(), fields:Object.keys(protection.inquiries),
      keyOf:row => [row.tenant,row.number], open:row => open(row.tenant,row.number) };
    const exact = await compareMigrationRows(configuration);
    assert.equal(exact.ok,true);
    assert.equal(exact.matched,3);
    const wrong = await compareMigrationRows({ ...configuration, after:[rows[0], rows[0], {...rows[1],number:100}],
      open:async () => ({ note:null, priority:"42", optedIn:false }) });
    assert.equal(wrong.ok,false);
    assert.deepEqual([wrong.duplicates,wrong.extra,wrong.missing,wrong.mismatches.priority],[1,1,2,1]);
    const store = createProtectedStore(options);
    await store.save(inquiries, { tenant:"A", number:2, optedIn:true });
    assert.deepEqual(await open("A", 2), { note: "", priority: 0, optedIn: true });
    await store.save(inquiries, { tenant:"A", number:3, note:null, priority:null, optedIn:false });
    assert.deepEqual(await open("A", 3), { note: null, priority: null, optedIn: false });
    await assert.rejects(store.save(inquiries, { tenant:"A", number:4, priority:"0", optedIn:false }), /Unsupported/);
    await assert.rejects(store.update(inquiries, { tenant:"A" }, { priority:1 }), /primary key/);
    await assert.rejects(store.update(inquiries, { tenant:"A", number:1 }, { priority:"1" }), /Unsupported/);
    assert.equal((await store.update(inquiries, { tenant:"A", number:1 }, { priority:null, optedIn:true })).status, "updated");
    assert.deepEqual(await open("A", 1), { note: "", priority: null, optedIn: true });
    assert.deepEqual(await open("B", 1), { note: null, priority: null, optedIn: null });
  } finally { raw.close(); }
});
