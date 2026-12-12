import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { eq } from "drizzle-orm";
import { sqliteTable, text } from "drizzle-orm/sqlite-core";
import { drizzle } from "drizzle-orm/sqlite-proxy";
import { createProtectedFieldsWriter, protectedFieldsColumn } from "@tsuifuda/drizzle";
import { defineProtectedFields } from "@tsuifuda/drizzle/fields";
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
