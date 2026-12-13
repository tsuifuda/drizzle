import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { sqliteTable, text } from "drizzle-orm/sqlite-core";
import { createProtectedFieldsWriter, protectedFieldsColumn } from "../src/index.mjs";
import { defineProtectedFields } from "../src/fields.mjs";
import { createProtectedRowReader, openProtectedFields } from "../src/browser.mjs";

const point = "04" + "01".repeat(64);
const envelope = { format: "pv-threshold-p256-hpke-v1", enc: point, ct: "de".repeat(32) };
const fixtureSeal = async () => envelope;

test("the writer registers only a record binding and fails closed on rejection", async () => {
  const calls = [];
  const writer = createProtectedFieldsWriter({ fields: ["name"], sealThresholdRecord: fixtureSeal,
    registry: { configuration: async () => ({ vaultId: "vault", publicKey: point }),
      register: async value => { calls.push(value); return false; } } });
  await assert.rejects(writer("row-1", { name: "name", extra: "no" }), /match/);
  assert.equal(calls.length, 0);
  await assert.rejects(writer("row-1", { name: "Fictional private field" }), /register/);
  assert.deepEqual(calls, [{ vaultId: "vault", recordId: "row-1", enc: point }]);
});

test("the SQLite column rejects plaintext and preserves the exact envelope", () => {
  const conn = new DatabaseSync(":memory:");
  try {
    conn.exec("CREATE TABLE inquiries(id TEXT PRIMARY KEY NOT NULL, details TEXT NOT NULL)");
    const inquiries = sqliteTable("inquiries", { id: text().primaryKey(), details: protectedFieldsColumn().notNull() });
    assert.throws(() => inquiries.details.mapToDriverValue("plaintext"), /encrypted record/);
    conn.prepare("INSERT INTO inquiries VALUES (?, ?)").run("source", inquiries.details.mapToDriverValue(envelope));
    const { details } = conn.prepare("SELECT details FROM inquiries").get();
    assert.equal(details, JSON.stringify(envelope));
    assert.deepEqual(inquiries.details.mapFromDriverValue(details), envelope);
  } finally { conn.close(); }
});

test("the browser helper checks field names before returning opened values", async () => {
  const sealed = { publicKey: point, recordId: "sample", envelope };
  assert.deepEqual(await openProtectedFields({ open: async () => '{"name":"Fictional"}' }, sealed, ["name"]),
    { name: "Fictional" });
  await assert.rejects(openProtectedFields({ open: async () => '{"unexpected":"not the requested field"}' }, sealed, ["name"]), /Unexpected/);
});


test("the same validated, immutable field list can be shared by browser and writer", async () => {
  assert.throws(() => defineProtectedFields(), /field names/);
  assert.throws(() => defineProtectedFields("name", "name"), /field names/);
  assert.throws(() => defineProtectedFields("constructor"), /field names/);
  const fields = defineProtectedFields("name", "contact");
  assert.ok(Object.isFrozen(fields));
  const writer = createProtectedFieldsWriter({ fields, sealThresholdRecord: fixtureSeal,
    registry: { configuration: async () => ({ vaultId: "vault", publicKey: point }), register: async () => true } });
  const record = await writer("sample", { name: "Fictional", contact: "someone@example.invalid" });
  const session = { open: async () => '{"name":"Fictional","contact":"someone@example.invalid"}' };
  assert.deepEqual(await openProtectedFields(session, { publicKey: point, recordId: "sample", envelope: record }, fields),
    { name: "Fictional", contact: "someone@example.invalid" });
});

test("a row reader uses the configured ciphertext and returns only requested fields", async () => {
  const list = createProtectedRowReader(["name"], { envelope: "summary", recordId: row => row.id + "-list" });
  const row = { id: "x", summary: envelope, details: { never: "use" } };
  let calls = 0;
  const session = { open: async (key, id, encrypted) => {
    calls++;
    assert.equal(key, point);
    assert.equal(id, "x-list");
    assert.deepEqual(encrypted, envelope);
    return '{"name":"Example","email":"not returned"}';
  } };
  assert.equal(list.has(row), true);
  assert.deepEqual(await list.open(session, row, point), { name: "Example" });
  assert.equal(list.has({ ...row, summary: null }), false);
  await assert.rejects(list.open(session, { ...row, summary: null }, point), /not available/);
  await assert.rejects(list.open(session, row), /identity/);
  assert.equal(calls, 1);
});
