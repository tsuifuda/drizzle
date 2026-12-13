import { and, count, eq, getTableColumns, getTableName, gt, is, isNotNull, isNull, or, sql } from "drizzle-orm";
import { SQLiteTable } from "drizzle-orm/sqlite-core";
import { createProtectedPayloadWriter } from "./index.mjs";
import { columnType, compatibleProtectedStorage, inspectPhysicalTable, invalidColumnValue, keyMatch, physicalProtectedStorageMatches, protectedColumnSpec, protectedSourceMismatches, rowKeys, sameColumnValue, validKeyValue } from "./sqlite-schema.mjs";
import { defineProtectedFields, defineProtection, valueMatchesField } from "./fields.mjs";
import { fieldFormat, parseProtectedPayload } from "./envelope.mjs";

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
    const currentFields = Object.keys(before[table] ?? {}).sort(), nextFields = Object.keys(after[table] ?? {}).sort();
    if (currentFields.some(field => nextFields.includes(field) &&
        (before[table][field].type !== after[table][field].type ||
         before[table][field].nullable !== after[table][field].nullable))) {
      throw new Error("Changing the type or nullability of an existing protected field is not supported");
    }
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


/** Generate a draft from explicit field names and the application's existing plaintext schema. */
export function draftProtectionFromSchema({ schema, fields } = {}) {
  if (!schema || !fields || typeof fields !== "object" || Array.isArray(fields)) throw new TypeError("Expected schema and field lists");
  const tables = [...new Set(Object.values(schema))].filter(table => is(table, SQLiteTable));
  return defineProtection(Object.fromEntries(Object.entries(fields).map(([name, list]) => {
    if (!Array.isArray(list)) throw new TypeError("Expected a list of fields: " + name);
    const matches = tables.filter(table => getTableName(table) === name);
    if (matches.length !== 1) throw new TypeError("Table not found in schema: " + name);
    const columns = getTableColumns(matches[0]);
    const keys = rowKeys(matches[0], columns);
    return [name, Object.fromEntries(defineProtectedFields(...list).map(field => {
      const column = columns[field], spec = protectedColumnSpec(column);
      if (!spec || keys.some(key => key.column === column)) throw new TypeError("Unsupported source column: " + name + "." + field);
      return [field, { ...spec, ...(column.default !== undefined && valueMatchesField(spec, column.default)
        ? { default: column.default } : {}) }];
    }))];
  })));
}

/** One table, with supported scalar source properties and nullable encrypted storage.
 * Designed for a trusted migration process, not a public route.
 */
export function createPlaintextMigration({ db, schema, protection, registry, table: name } = {}) {
  const fields = defineProtection(protection)[name], names = fields && Object.keys(fields);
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
  const mismatches = protectedSourceMismatches(names, fields, source);
  if (mismatches.length) {
    const error = new TypeError("Source field definitions do not match protection configuration");
    error.migrationIssue = { reason: "source-definition-mismatch", fields: mismatches.map(item => item.field), mismatches };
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
      return { reason: "primary-key-mismatch" };
    }
    if (!physicalProtectedStorageMatches(actual, cols)) return { reason: "storage-schema-mismatch" };
    const different = names.filter(field => {
      const info = actual.find(column => column.name === source[field].name);
      const type = fields[field].type === "text" ? "TEXT" : "INTEGER";
      return !info || info.type?.trim().toUpperCase() !== type || Boolean(Number(info.required)) !== !fields[field].nullable;
    });
    if (different.length) return { reason: "source-db-schema-mismatch", fields: different };
  }
  async function preview() {
    const issue = await checkPhysicalSchema();
    if (issue) {
      const error = new TypeError("Database schema does not match the Drizzle definition");
      error.migrationIssue = issue;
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
      if (issue) return result("blocked", issue.reason);
      const [broken] = await db.select({ one: sql`1` }).from(table).where(partial).limit(1);
      if (broken) return result("blocked", "incomplete");
      // Completed rows never qualify again, so the database itself is the resume point.
      rows = await db.select({ ids: keyFields, sources: source, invalid: sql`case when ${invalid} then 1 else 0 end` })
        .from(table).where(empty).orderBy(...keys.map(({ column }) => column)).limit(limit);
    } catch { return result("blocked", "read"); }
    if (rows.some(row => row.invalid || keys.some(({ key, column }) =>
      !validKeyValue(column, row.ids[key])) ||
      names.some(field => !valueMatchesField(fields[field], row.sources[field])))) return result("blocked", "invalid-plaintext");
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


/** Inspect storage only. No Relay, passkey, decryption, or writes are needed. */
export function createMigrationVerifier({ db, schema, protection, table: name } = {}) {
  const fields = defineProtection(protection)[name], names = fields && Object.keys(fields);
  const tables = [...new Set(Object.values(schema ?? {}))].filter(table =>
    is(table, SQLiteTable) && getTableName(table) === name);
  if (!names || tables.length !== 1 || typeof db?.select !== "function") {
    throw new TypeError("A configured SQLite or D1 table is required");
  }
  const [table] = tables, columns = getTableColumns(table), keys = rowKeys(table, columns);
  if (!keys.length || !compatibleProtectedStorage(columns) ||
      keys.some(({ column }) => column === columns.protectedRecordId || column === columns.protectedDetails)) {
    throw new TypeError("A supported primary key and protected storage are required");
  }
  const keyFields = Object.fromEntries(keys.map(({ key, column }) => [key, column]));
  const invalidKey = or(...keys.map(({ column }) => invalidColumnValue(column, true)));
  function validCursor(cursor) {
    return cursor && typeof cursor === "object" && Object.keys(cursor).length === keys.length &&
      keys.every(({ key, column }) => Object.hasOwn(cursor, key) && validKeyValue(column, cursor[key]));
  }
  return Object.freeze({
    async inspect() {
      const actual = await inspectPhysicalTable(db, name);
      const primary = actual.filter(item => Number(item.primary) > 0);
      if (primary.length !== keys.length || keys.some(({ column }) => !primary.some(item => item.name === column.name))) {
        throw new Error("Database primary key does not match the schema");
      }
      const body = actual.find(item => item.name === columns.protectedDetails.name);
      const id = actual.find(item => item.name === columns.protectedRecordId.name);
      if (!body || !id || [body, id].some(col => col.type?.trim().toUpperCase() !== "TEXT") ||
          Number(body.required) !== Number(id.required)) throw new Error("Database protected storage does not match");
      const [badKey] = await db.select({ one: sql`1` }).from(table).where(invalidKey).limit(1);
      if (badKey) throw new Error("Unsupported primary key value in database");
      return { table: name, notNull: Number(body.required) === 1 };
    },
    async runBatch({ cursor = null, limit = 100 } = {}) {
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000 || (cursor !== null && !validCursor(cursor))) {
        throw new TypeError("Invalid verification limit or cursor");
      }
      const after = cursor === null ? undefined : or(...keys.map(({ key, column }, i) =>
        and(...keys.slice(0, i).map(item => eq(item.column, cursor[item.key])), gt(column, cursor[key]))));
      const rows = await db.select({ ids: keyFields, id: columns.protectedRecordId, body: sql`${columns.protectedDetails}` })
        .from(table).where(after).orderBy(...keys.map(({ column }) => column)).limit(limit);
      const totals = { rows: rows.length, pending: 0, incomplete: 0, malformed: 0, legacyRows: 0 };
      for (const row of rows) {
        if (!validCursor(row.ids)) throw new Error("Unsupported primary key value in database");
        if (row.id === null && row.body === null) { totals.pending++; continue; }
        if (row.id === null || row.body === null) { totals.incomplete++; continue; }
        try {
          if (!validId(row.id) || typeof row.body !== "string") throw new Error();
          const payload = parseProtectedPayload(JSON.parse(row.body));
          if (payload.format !== fieldFormat) totals.legacyRows++;
          else if (names.some(field => !Object.hasOwn(payload.fields, field))) {
            if (payload.legacy) totals.legacyRows++;
            else totals.malformed++;
          }
        } catch { totals.malformed++; }
      }
      const done = rows.length < limit;
      return { ...totals, done, cursor: done ? null : rows.at(-1).ids };
    },
  });
}

export { migrationDraftDigest, runCutoverJob } from "./cutover-runtime.mjs";
