import { parseEnvelope } from "./envelope.mjs";

const validId = id => typeof id === "string" && /^[a-zA-Z0-9_.-]{1,128}$/.test(id);
const validRevision = revision => (typeof revision === "string" && revision.length > 0 && revision.length <= 256) ||
  Number.isSafeInteger(revision);

/**
 * Backfill one bounded batch from a trusted write process.
 * The adapter must atomically save the encrypted record ID and envelope
 * only while the old row revision matches and the destination is still empty.
 */
export async function migrateProtectedFieldsBatch({ read, save, writer, cursor = null, limit = 25 } = {}) {
  if (typeof read !== "function" || typeof save !== "function" || typeof writer !== "function" ||
      (cursor !== null && !validId(cursor)) || !Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new TypeError("Invalid protected fields migration options");
  }
  let migrated = 0, skipped = 0;
  const result = (state, blocked) => ({ state, cursor, migrated, skipped, ...(blocked ? { blocked } : {}) });
  let rows;
  try { rows = await read({ after: cursor, limit }); }
  catch { return result("blocked", { id: null, reason: "read" }); }
  if (!Array.isArray(rows) || rows.length > limit) return result("blocked", { id: null, reason: "invalid-batch" });

  // Check the entire page before writing anything. ASCII IDs have the same
  // ordering here and in SQLite/D1 with BINARY collation.
  let previous = cursor;
  for (const row of rows) {
    if (!validId(row?.id) || !validRevision(row.revision) || (previous !== null && row.id <= previous) ||
        !row.values || typeof row.values !== "object" || Array.isArray(row.values)) {
      return result("blocked", { id: null, reason: "invalid-batch" });
    }
    previous = row.id;
  }
  for (const { id, revision, values } of rows) {
    const recordId = crypto.randomUUID();
    let envelope;
    try { envelope = parseEnvelope(await writer(recordId, values)); }
    catch { return result("blocked", { id, reason: "encrypt" }); }
    let outcome;
    try { outcome = await save({ id, revision, recordId, envelope }); }
    catch { return result("blocked", { id, reason: "save" }); }
    if (outcome === "saved") migrated++;
    else if (outcome === "already-migrated") skipped++;
    else return result("blocked", { id, reason: outcome === "changed" ? "changed" : "save" });
    cursor = id;
  }
  return result(rows.length < limit ? "done" : "more");
}
