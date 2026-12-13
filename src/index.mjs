import { sealThresholdRecord as sdkSealThresholdRecord } from "@tsuifuda/sdk/threshold";
import { and, eq, getTableColumns, getTableName, is, isNull } from "drizzle-orm";
import { customType, getTableConfig, SQLiteTable, text } from "drizzle-orm/sqlite-core";
import { defineProtectedFields, defineProtection, legacyPlaintextTables } from "./fields.mjs";

import { parseEnvelope } from "./envelope.mjs";

/** SQLite/D1 column for the opaque SDK envelope. This never decrypts on read. */
const encodeEnvelope = value => JSON.stringify(parseEnvelope(value));
export const protectedFieldsColumn = customType({
  dataType: () => "text",
  toDriver: encodeEnvelope,
  fromDriver: value => parseEnvelope(JSON.parse(value)),
});

const validId = id => typeof id === "string" && /^[a-zA-Z0-9_.-]{1,128}$/.test(id);

/**
 * Server-only helper. Uses the installed SDK unless explicitly overridden. Pass a private
 * ThresholdRegistry binding. Accept plaintext values, never caller-supplied envelopes.
 */
export function createProtectedFieldsWriter({ sealThresholdRecord = sdkSealThresholdRecord, registry, fields }) {
  if (typeof sealThresholdRecord !== "function" || typeof registry?.configuration !== "function" ||
    typeof registry?.register !== "function" || !Array.isArray(fields)) {
    throw new TypeError("Invalid protected fields configuration");
  }
  const names = defineProtectedFields(...fields);
  return async (recordId, values) => {
    if (!validId(recordId) || !values || (Object.getPrototypeOf(values) !== Object.prototype &&
      Object.getPrototypeOf(values) !== null) || Reflect.ownKeys(values).length !== names.length ||
      names.some(key => !Object.hasOwn(values, key) || typeof values[key] !== "string")) {
      throw new TypeError("Protected fields must match the configured names");
    }
    const plaintext = JSON.stringify(Object.fromEntries(names.map(key => [key, values[key]])));
    const cfg = await registry.configuration();
    if (!validId(cfg?.vaultId) || typeof cfg?.publicKey !== "string" ||
      !/^04[0-9a-f]{128}$/.test(cfg.publicKey)) {
      throw new Error("Tsuifuda is not configured");
    }
    const { vaultId, publicKey } = cfg;
    const envelope = parseEnvelope(await sealThresholdRecord(publicKey, recordId, plaintext));
    if (await registry.register({ vaultId, recordId, enc: envelope.enc }) !== true) {
      throw new Error("Could not register the encrypted record");
    }
    return envelope;
  };
}

/** Fixed storage columns; migration columns can be nullable until the backfill finishes. */
export function protectedColumns({ nullable = false } = {}) {
  if (typeof nullable !== "boolean") throw new TypeError("Invalid protected column nullability");
  const id = text("protected_record_id").unique();
  const details = protectedFieldsColumn("protected_details");
  return {
    protectedRecordId: nullable ? id : id.notNull(),
    protectedDetails: nullable ? details : details.notNull(),
  };
}

const storage = ["protectedRecordId", "protectedDetails"];
const probe = { format: "pv-threshold-p256-hpke-v1", enc: "04" + "00".repeat(64), ct: "00".repeat(16) };
function compatibleColumns(columns, mirror) {
  const { protectedRecordId, protectedDetails } = columns;
  if (protectedRecordId?.dataType !== "string" || !protectedDetails || (!mirror && (!protectedRecordId.notNull || !protectedDetails.notNull))) return false;
  try {
    return protectedDetails.mapToDriverValue(probe) === encodeEnvelope(probe) &&
      encodeEnvelope(protectedDetails.mapFromDriverValue(encodeEnvelope(probe))) === encodeEnvelope(probe);
  } catch { return false; }
}

function rowKey(table, columns) {
  const keys = new Set(Object.values(columns).filter(column => column.primary));
  for (const pk of getTableConfig(table).primaryKeys) for (const column of pk.columns) keys.add(column);
  if (keys.size !== 1) return null;
  const [column] = keys;
  const key = Object.keys(columns).find(key => columns[key] === column);
  return key && !storage.includes(key) ? { key, column } : null;
}

function splitValues(entry, values, updating = false) {
  if (!values || (Object.getPrototypeOf(values) !== Object.prototype && Object.getPrototypeOf(values) !== null)) {
    throw new TypeError("Write values must be a plain object");
  }
  const { columns, names, mirror, key: row } = entry;
  const plain = Object.create(null), protectedValues = Object.create(null);
  for (const key of Reflect.ownKeys(values)) {
    const descriptor = Object.getOwnPropertyDescriptor(values, key);
    if (typeof key !== "string" || !Object.hasOwn(descriptor, "value") || storage.includes(key) || (updating && row?.key === key)) {
      throw new TypeError("Invalid field for protected write");
    }
    if (names.includes(key)) {
      if (typeof descriptor.value !== "string") throw new TypeError("Protected values must be text");
      protectedValues[key] = descriptor.value;
      if (mirror) plain[key] = descriptor.value;
    } else if (Object.hasOwn(columns, key)) plain[key] = descriptor.value;
    else throw new TypeError("Unknown field for protected write");
  }
  if (updating) return { plain, protectedValues };
  for (const [key, column] of Object.entries(columns)) {
    if (!storage.includes(key) && column.notNull &&
        (plain[key] === null || (plain[key] === undefined && !column.hasDefault && !column.generated))) {
      throw new TypeError("Required Drizzle field is missing");
    }
  }
  return { plain, protectedValues };
}

const same = (column, value) => value === null ? isNull(column) : eq(column, value);

/** Write through Drizzle without exposing plaintext unless legacy mirroring was explicitly enabled. */
export function createProtectedStore({ db, schema, protection, registry } = {}) {
  if (typeof db?.insert !== "function" || !schema || typeof schema !== "object") {
    throw new TypeError("A Drizzle database and schema are required");
  }
  const mirrors = new Set(legacyPlaintextTables(protection));
  const config = defineProtection(protection);
  const entries = new Map(), claimed = new Set();
  for (const table of new Set(Object.values(schema))) {
    if (!is(table, SQLiteTable)) continue;
    const name = getTableName(table), columns = getTableColumns(table), names = config[name], mirror = mirrors.has(name);
    if (!names) {
      if (storage.some(key => Object.hasOwn(columns, key))) throw new Error("Protected table is missing from the configuration");
      continue;
    }
    const key = rowKey(table, columns);
    const hasPlainConflict = field => Object.entries(columns).some(([property, column]) =>
      property.toLowerCase() === field.toLowerCase() || column.name.toLowerCase() === field.toLowerCase());
    if (claimed.has(name) || !compatibleColumns(columns, mirror) ||
        names.some(field => storage.includes(field) || field === key?.key ||
          (mirror ? columns[field]?.dataType !== "string" || columns[field]?.generated : hasPlainConflict(field)))) {
      throw new Error("Protected table schema does not match its configuration");
    }
    claimed.add(name);
    entries.set(table, { columns, names, mirror, key, writer: createProtectedFieldsWriter({ fields: names, registry }) });
  }
  if (claimed.size !== Object.keys(config).length) throw new Error("Configured protected table was not found in the schema");

  function entryFor(table) {
    const entry = entries.get(table);
    if (!entry) throw new Error("Table is not configured for protected writes");
    return entry;
  }
  return Object.freeze({
    async save(table, values) {
      const entry = entryFor(table);
      const { plain, protectedValues } = splitValues(entry, values);
      const recordId = crypto.randomUUID();
      const envelope = await entry.writer(recordId, protectedValues);
      await db.insert(table).values({ ...plain, protectedRecordId: recordId, protectedDetails: envelope });
      return { recordId };
    },

    async update(table, id, values) {
      const entry = entryFor(table), { key, columns, names, mirror, writer } = entry;
      if (typeof db.update !== "function" || typeof db.select !== "function" || !key ||
          !((typeof id === "string" && id.length) || Number.isSafeInteger(id) || typeof id === "bigint")) {
        throw new TypeError("Protected updates need a single primary key");
      }
      const { plain, protectedValues } = splitValues(entry, values, true);
      const touched = Object.keys(protectedValues).length;
      if (!touched && !Object.keys(plain).length) throw new TypeError("No values to update");
      const match = eq(key.column, id);
      if (!touched) {
        const [updated] = await db.update(table).set({ ...plain }).where(match).returning({ key: key.column });
        return updated ? { status: "updated" } : { status: "not-found" };
      }
      const selected = { protectedRecordId: columns.protectedRecordId };
      if (mirror) for (const name of names) selected[name] = columns[name];
      const [current] = await db.select(selected).from(table).where(match).limit(1);
      if (!current) return { status: "not-found" };
      if (mirror) for (const name of names) if (!Object.hasOwn(protectedValues, name)) protectedValues[name] = current[name];
      // Outside transition mode the write server must not decrypt existing values.
      const recordId = crypto.randomUUID();
      const envelope = await writer(recordId, protectedValues);
      const [updated] = await db.update(table)
        .set({ ...plain, protectedRecordId: recordId, protectedDetails: envelope })
        .where(and(match, same(columns.protectedRecordId, current.protectedRecordId),
          ...(mirror ? names.map(name => same(columns[name], current[name])) : [])))
        .returning({ key: key.column });
      return updated ? { status: "updated", recordId } : { status: "conflict" };
    },
  });
}
