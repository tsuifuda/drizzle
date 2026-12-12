import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { createProtectedFieldsWriter } from "@tsuifuda/drizzle";
import { migrateProtectedFieldsBatch } from "@tsuifuda/drizzle/migration";
import { combineThresholdPublicShares, createThresholdShare, makeThresholdContribution, openThresholdRecord } from "@tsuifuda/sdk/threshold";

test("migrates SQLite rows in batches and resumes after a concurrent edit or save failure", async () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(`CREATE TABLE records(id TEXT PRIMARY KEY, revision INTEGER NOT NULL, full_name TEXT NOT NULL,
             encrypted_id TEXT, encrypted TEXT);
             INSERT INTO records VALUES ('a',1,'Test A',NULL,NULL),('b',1,'Test B',NULL,NULL),('c',1,'Test C',NULL,NULL)`);
    const left = createThresholdShare(), right = createThresholdShare();
    const publicKey = combineThresholdPublicShares(left.publicShare, right.publicShare);
    const registered = new Map();
    const seal = createProtectedFieldsWriter({ fields: ["name"], registry: {
      configuration: async () => ({ vaultId: "example-vault", publicKey }),
      register: async ({ recordId, enc }) => { assert.equal(registered.has(recordId), false); registered.set(recordId, enc); return true; },
    } });
    const queues = new Map();
    let conflict = true, fail = true;
    const options = {
      limit: 2,
      read: async ({ after, limit }) => db.prepare(
        "SELECT id,revision,full_name FROM records WHERE encrypted IS NULL AND id COLLATE BINARY > ? ORDER BY id COLLATE BINARY LIMIT ?",
      ).all(after ?? "", limit).map(({ id, revision, full_name }) => ({ id, revision, values: { name: full_name } })),
      writer: seal,
      async save({ id, revision, recordId, envelope }) {
        queues.set(id, [...(queues.get(id) ?? []), recordId]);
        if (id === "b" && conflict) {
          conflict = false;
          db.prepare("UPDATE records SET full_name=?,revision=revision+1 WHERE id=?").run("Updated B", id);
        }
        if (id === "c" && fail) { fail = false; throw Error("database did not save"); }
        const update = db.prepare("UPDATE records SET encrypted_id=?,encrypted=? WHERE id=? AND revision=? AND encrypted IS NULL");
        if (update.run(recordId, JSON.stringify(envelope), id, revision).changes === 1) return "saved";
        return db.prepare("SELECT encrypted FROM records WHERE id=?").get(id)?.encrypted ? "already-migrated" : "changed";
      },
    };
    const first = await migrateProtectedFieldsBatch(options);
    assert.deepEqual(first, { state: "blocked", cursor: "a", migrated: 1, skipped: 0, blocked: { id: "b", reason: "changed" } });
    const next = await migrateProtectedFieldsBatch({ ...options, cursor: first.cursor });
    assert.deepEqual(next, { state: "blocked", cursor: "b", migrated: 1, skipped: 0, blocked: { id: "c", reason: "save" } });
    const last = await migrateProtectedFieldsBatch({ ...options, cursor: next.cursor });
    assert.deepEqual(last, { state: "done", cursor: "c", migrated: 1, skipped: 0 });
    assert.equal(new Set(queues.get("b")).size, 2);
    assert.equal(new Set(queues.get("c")).size, 2);
    assert.deepEqual(await migrateProtectedFieldsBatch(options), { state: "done", cursor: null, migrated: 0, skipped: 0 });
    for (const { encrypted_id, encrypted, full_name } of db.prepare("SELECT * FROM records ORDER BY id").all()) {
      assert.doesNotMatch(encrypted, /Test [AC]|Updated B/);
      const envelope = JSON.parse(encrypted);
      assert.equal(registered.get(encrypted_id), envelope.enc);
      assert.deepEqual(JSON.parse(await openThresholdRecord(publicKey, encrypted_id, envelope, left.secret,
        makeThresholdContribution(right.secret, envelope.enc))), { name: full_name });
    }
  } finally { db.close(); }
});

test("invalid pages write nothing and errors do not echo plaintext", async () => {
  const row = id => ({ id, revision: 1, values: { name: "fictional plaintext" } });
  let calls = 0;
  const impl = { read: async () => [row("b"), row("a")],
    writer: async () => { calls++; throw Error("fictional plaintext"); }, save: async () => "saved" };
  assert.deepEqual(await migrateProtectedFieldsBatch(impl), {
    state: "blocked", cursor: null, migrated: 0, skipped: 0, blocked: { id: null, reason: "invalid-batch" },
  });
  assert.equal(calls, 0);
  const blocked = await migrateProtectedFieldsBatch({ ...impl, read: async () => [row("a")] });
  assert.equal(blocked.blocked.reason, "encrypt");
  assert.doesNotMatch(JSON.stringify(blocked), /fictional plaintext/);
});

test("an already-migrated row can be skipped without stopping later rows", async () => {
  const envelope = { format: "pv-threshold-p256-hpke-v1", enc: "04" + "11".repeat(64), ct: "aa".repeat(20) };
  const result = await migrateProtectedFieldsBatch({
    read: async () => ["a", "b"].map(id => ({ id, revision: 1, values: { contact: "fiction@example.invalid" } })),
    writer: async () => envelope,
    save: async ({ id }) => id === "a" ? "already-migrated" : "saved",
    limit: 2,
  });
  assert.deepEqual(result, { state: "more", cursor: "b", migrated: 1, skipped: 1 });
});
