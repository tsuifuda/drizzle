import { and, count, getTableColumns, getTableName, is, isNotNull, isNull, or, sql } from "drizzle-orm";
import { SQLiteTable } from "drizzle-orm/sqlite-core";
import { createProtectedPayloadWriter } from "./index.mjs";
import { columnType, compatibleProtectedStorage, inspectPhysicalTable, invalidColumnValue, keyMatch, physicalProtectedStorageMatches, rowKeys, sameColumnValue, validColumnValue, validKeyValue } from "./sqlite-schema.mjs";
import { defineProtection } from "./fields.mjs";
import { parseProtectedPayload } from "./envelope.mjs";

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
    try { envelope = parseProtectedPayload(await writer(recordId, values)); }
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

function snapshot(value) {
  if (value && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null) &&
      Reflect.ownKeys(value).length === 0) return Object.freeze(Object.create(null));
  return defineProtection(value);
}
const countIsValid = value => Number.isSafeInteger(value) && value >= 0;

/**
 * Compare two explicit snapshots. The only callback is a read-only counter;
 * do not read field values, register ciphertext, or decrypt anything here.
 */
export async function planProtectedFieldsMigration({ previous, desired, countRows } = {}) {
  if (typeof countRows !== "function") throw new TypeError("A read-only migration counter is required");
  const before = snapshot(previous), after = snapshot(desired);
  const tables = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();
  const changes = [];
  let totalRows = 0;
  for (const table of tables) {
    const currentFields = [...(before[table] ?? [])].sort(), nextFields = [...(after[table] ?? [])].sort();
    const added = nextFields.filter(field => !currentFields.includes(field));
    const removed = currentFields.filter(field => !nextFields.includes(field));
    if (!added.length && !removed.length) continue;
    const kind = !currentFields.length ? "encrypt" : !nextFields.length ? "decrypt" : "reconfigure";
    const scope = Object.freeze({ table, kind, currentFields: Object.freeze(currentFields), nextFields: Object.freeze(nextFields),
      added: Object.freeze(added), removed: Object.freeze(removed) });
    const { plainRows, encryptedRows } = await countRows(scope) ?? {};
    if (!countIsValid(plainRows) || !countIsValid(encryptedRows) ||
        (kind === "encrypt" && encryptedRows !== 0) || (kind === "decrypt" && plainRows !== 0)) {
      throw new TypeError("Invalid migration row counts");
    }
    const affectedRows = plainRows + encryptedRows;
    totalRows += affectedRows;
    if (!Number.isSafeInteger(totalRows)) throw new RangeError("Migration count is too large");
    changes.push({ ...scope, plainRows, encryptedRows, affectedRows, requiresAuthorizedDevice: encryptedRows > 0 && removed.length > 0 });
  }
  return { mode: "dry-run", totalRows, changes };
}


/** One table, with supported scalar source properties and nullable encrypted storage.
 * Designed for a trusted migration process, not a public route.
 */
export function createPlaintextMigration({ db, schema, protection, registry, table: name } = {}) {
  const names = defineProtection(protection)[name];
  const tables = [...new Set(Object.values(schema ?? {}))].filter(table =>
    is(table, SQLiteTable) && getTableName(table) === name);
  if (typeof db?.select !== "function" || !names || tables.length !== 1) {
    throw new TypeError("A configured SQLite or D1 table is required");
  }
  const [table] = tables, cols = getTableColumns(table);
  const { protectedRecordId: destinationId, protectedDetails: destination } = cols;
  const keys = rowKeys(table, cols);
  const source = Object.fromEntries(names.map(field => [field, cols[field]]));
  const unsupported = names.filter(field => !columnType(source[field]) ||
    keys.some(({ column }) => column === source[field]) || source[field] === destination || source[field] === destinationId);
  if (!keys.length || keys.some(({ column }) => column === destination || column === destinationId) ||
      !compatibleProtectedStorage(cols) || destination.notNull || destinationId.notNull || unsupported.length) {
    const error = new TypeError("Expected a supported primary key, legacy columns and nullable protected storage");
    error.migrationIssue = unsupported.length ? { reason: "unsupported-columns", fields: unsupported } :
      !keys.length ? { reason: "unsupported-primary-key" } : { reason: "invalid-storage" };
    throw error;
  }
  const keyFields = Object.fromEntries(keys.map(({ key, column }) => [key, column]));
  const empty = and(isNull(destination), isNull(destinationId));
  const partial = or(and(isNull(destination), isNotNull(destinationId)), and(isNotNull(destination), isNull(destinationId)));
  const invalidSources = names.map(field => [field, invalidColumnValue(source[field])]);
  const invalid = or(...invalidSources.map(([, predicate]) => predicate),
    ...keys.map(({ column }) => invalidColumnValue(column, true)));
  async function tally(predicate) {
    const [row] = await db.select({ value: count() }).from(table).where(predicate);
    return row.value;
  }
  async function checkPhysicalSchema() {
    const actual = await inspectPhysicalTable(db, name);
    const primary = actual.filter(item => Number(item.primary) > 0);
    if (primary.length !== keys.length || keys.some(({ column }) => !primary.some(item => item.name === column.name))) {
      return "primary-key-mismatch";
    }
    if (!physicalProtectedStorageMatches(actual, cols)) return "storage-schema-mismatch";
  }
  async function preview() {
    const issue = await checkPhysicalSchema();
    if (issue) {
      const error = new TypeError("Database schema does not match the Drizzle definition");
      error.migrationIssue = { reason: issue };
      throw error;
    }
    const pending = await tally(empty);
    const incomplete = await tally(partial);
    const invalidPlaintext = await tally(and(empty, invalid));
    const warnings = [];
    for (const field of names) {
      const column = source[field], type = columnType(column);
      if (type !== "string") warnings.push({ field, type, rows: await tally(and(empty, isNotNull(column))) });
    }
    const invalidFields = [];
    if (invalidPlaintext) {
      for (const [field, predicate] of [...invalidSources, ...keys.map(({ key, column }) =>
        [key, invalidColumnValue(column, true)])]) {
        if (await tally(and(empty, predicate))) invalidFields.push(field);
      }
    }
    return { table: name, fields: [...names], pending, incomplete, invalidPlaintext,
      ...(warnings.length ? { warnings } : {}), ...(invalidFields.length ? { invalidFields } : {}) };
  }
  async function runBatch({ limit = 25 } = {}) {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100 || typeof db.update !== "function") {
      throw new TypeError("Invalid backfill batch size or writable database");
    }
    const writer = createProtectedPayloadWriter({ fields: names, registry });
    let migrated = 0, skipped = 0;
    const result = (state, reason) => ({ state, migrated, skipped, ...(reason ? { reason } : {}) });
    let rows;
    try {
      const issue = await checkPhysicalSchema();
      if (issue) return result("blocked", issue);
      const [broken] = await db.select({ one: sql`1` }).from(table).where(partial).limit(1);
      if (broken) return result("blocked", "incomplete");
      // Completed rows never qualify again, so the database itself is the resume point.
      rows = await db.select({ ids: keyFields, sources: source, invalid: sql`case when ${invalid} then 1 else 0 end` })
        .from(table).where(empty).orderBy(...keys.map(({ column }) => column)).limit(limit);
    } catch { return result("blocked", "read"); }
    if (rows.some(row => row.invalid || keys.some(({ key, column }) =>
      !validKeyValue(column, row.ids[key])) ||
      names.some(field => !validColumnValue(source[field], row.sources[field])))) return result("blocked", "invalid-plaintext");
    for (const { ids, sources } of rows) {
      const recordId = crypto.randomUUID();
      let payload;
      try { payload = await writer(recordId, sources); }
      catch { return result("blocked", "encrypt"); }
      try {
        // Exact comparisons protect even columns configured with a case-insensitive collation.
        const unchanged = names.map(field => sameColumnValue(source[field], sources[field]));
        const match = keyMatch(keys, ids);
        const [updated] = await db.update(table).set({ protectedRecordId: recordId, protectedDetails: payload })
          .where(and(match, empty, ...unchanged)).returning({ key: keys[0].column });
        if (updated) { migrated++; continue; }
        const [current] = await db.select({ complete: sql`(${destinationId} IS NOT NULL AND ${destination} IS NOT NULL)` })
          .from(table).where(match).limit(1);
        if (current?.complete === 1 || current?.complete === true) { skipped++; continue; }
        return result("blocked", "changed");
      } catch { return result("blocked", "save"); }
    }
    return result(rows.length === limit ? "more" : "done");
  }
  return Object.freeze({ preview, runBatch });
}
