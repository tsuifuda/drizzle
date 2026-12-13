import { sealThresholdRecord as sdkSealThresholdRecord } from "@tsuifuda/sdk/threshold";
import { and, getTableColumns, getTableName, is, isNull, or, sql } from "drizzle-orm";
import { customType, SQLiteTable, text } from "drizzle-orm/sqlite-core";
import { defineProtectedFields, defineProtection, legacyPlaintextTables, mirroredRestorationFields, valueMatchesField } from "./fields.mjs";

import { fieldFormat, parseEnvelope, parseProtectedPayload, protectedValueType } from "./envelope.mjs";

import { columnType, compatibleProtectedStorage, invalidColumnValue, keyMatch, protectedSourceMismatches, rowKeys, sameColumnValue, validKeyValue } from "./sqlite-schema.mjs";

/** SQLite/D1 column for the opaque SDK envelope. This never decrypts on read. */
const encodeEnvelope = value => JSON.stringify(parseEnvelope(value));
const encodePayload = value => JSON.stringify(parseProtectedPayload(value));
const protectedPayloadColumn = customType({
  dataType: () => "text",
  toDriver: encodePayload,
  fromDriver: value => parseProtectedPayload(JSON.parse(value)),
});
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
function createSealer({ sealThresholdRecord = sdkSealThresholdRecord, registry }) {
  if (typeof sealThresholdRecord !== "function" || typeof registry?.configuration !== "function" ||
      typeof registry?.register !== "function") throw new TypeError("Invalid protected fields configuration");
  return async () => {
    const cfg = await registry.configuration();
    if (!validId(cfg?.vaultId) || typeof cfg?.publicKey !== "string" ||
        !/^04[0-9a-f]{128}$/.test(cfg.publicKey)) throw new Error("Tsuifuda is not configured");
    const { vaultId, publicKey } = cfg;
    return async (recordId, plaintext) => {
      const envelope = parseEnvelope(await sealThresholdRecord(publicKey, recordId, plaintext));
      if (await registry.register({ vaultId, recordId, enc: envelope.enc }) !== true) {
        throw new Error("Could not register the encrypted record");
      }
      return envelope;
    };
  };
}

function createWriter({ registry, sealThresholdRecord, fields }, individual) {
  if (!Array.isArray(fields)) throw new TypeError("Invalid protected fields configuration");
  const prepare = createSealer({ registry, sealThresholdRecord });
  const names = defineProtectedFields(...fields);
  return async (recordId, values, partial = false) => {
    if (!validId(recordId) || !values || (Object.getPrototypeOf(values) !== Object.prototype &&
      Object.getPrototypeOf(values) !== null) || (!partial && Reflect.ownKeys(values).length !== names.length) ||
      !Reflect.ownKeys(values).length || Reflect.ownKeys(values).some(key => !names.includes(key) ||
        !(individual ? values[key] === null || protectedValueType(values[key]) : typeof values[key] === "string"))) {
      throw new TypeError("Protected fields must match the configured names");
    }
    if (!individual) {
      const seal = await prepare();
      return seal(recordId, JSON.stringify(Object.fromEntries(names.map(key => [key, values[key]]))));
    }
    const fields = {};
    let seal;
    for (const name of names) {
      if (!Object.hasOwn(values, name)) continue;
      const value = values[name];
      if (value === null) { fields[name] = null; continue; }
      seal ??= await prepare();
      const fieldId = crypto.randomUUID();
      fields[name] = { recordId: fieldId, envelope: await seal(fieldId,
        JSON.stringify({ rowId: recordId, field: name, type: protectedValueType(value), value })) };
    }
    return { format: fieldFormat, fields };
  };
}

// Keep the explicit low-level writer compatible with consumers of single SDK envelopes.
export function createProtectedFieldsWriter(options) {
  const writer = createWriter(options, false);
  return (recordId, values) => writer(recordId, values);
}

/** Like the low-level writer, but writes independent items for protectedColumns and new backfills. */
export function createProtectedPayloadWriter(options) {
  const writer = createWriter(options, true);
  return (recordId, values) => writer(recordId, values);
}

/** Fixed storage columns; migration columns can be nullable until the backfill finishes. */
export function protectedColumns({ nullable = true } = {}) {
  if (typeof nullable !== "boolean") throw new TypeError("Invalid protected column nullability");
  const id = text("protected_record_id").unique();
  const details = protectedPayloadColumn("protected_details");
  return {
    protectedRecordId: nullable ? id : id.notNull(),
    protectedDetails: nullable ? details : details.notNull(),
  };
}

const storage = ["protectedRecordId", "protectedDetails"];
function splitValues(entry, values, updating = false) {
  if (!values || (Object.getPrototypeOf(values) !== Object.prototype && Object.getPrototypeOf(values) !== null)) {
    throw new TypeError("Write values must be a plain object");
  }
  const { columns, names, fields, mirror, keys } = entry;
  const plain = Object.create(null), protectedValues = Object.create(null);
  for (const key of Reflect.ownKeys(values)) {
    const descriptor = Object.getOwnPropertyDescriptor(values, key);
    if (typeof key !== "string" || !Object.hasOwn(descriptor, "value") || storage.includes(key) || (updating && keys.some(part => part.key === key))) {
      throw new TypeError("Invalid field for protected write");
    }
    if (names.includes(key)) {
      if (!valueMatchesField(fields[key], descriptor.value)) {
        throw new TypeError("Unsupported protected value or column type: " + key);
      }
      protectedValues[key] = descriptor.value;
      if (mirror.has(key)) plain[key] = descriptor.value;
    } else if (Object.hasOwn(columns, key)) plain[key] = descriptor.value;
    else throw new TypeError("Unknown field for protected write");
  }
  if (updating) return { plain, protectedValues };
  for (const key of names) {
    if (Object.hasOwn(protectedValues, key)) continue;
    if (!Object.hasOwn(fields[key], "default")) throw new TypeError("Protected fields must match the configured names: " + key);
    protectedValues[key] = fields[key].default;
    if (mirror.has(key)) plain[key] = fields[key].default;
  }
  for (const [key, column] of Object.entries(columns)) {
    if (!storage.includes(key) && column.notNull &&
        (plain[key] === null || (plain[key] === undefined && !column.hasDefault && !column.generated))) {
      throw new TypeError("Required Drizzle field is missing");
    }
  }
  return { plain, protectedValues };
}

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
    const name = getTableName(table), columns = getTableColumns(table), fields = config[name], legacy = mirrors.has(name);
    if (!fields) {
      if (storage.some(key => Object.hasOwn(columns, key))) throw new Error("Protected table is missing from the configuration");
      continue;
    }
    const names = Object.keys(fields);
    const restored = mirroredRestorationFields(protection,name);
    const mirror = new Set(legacy?names:restored);
    const keys = rowKeys(table, columns);
    const hasPlainConflict = field => Object.entries(columns).some(([property, column]) =>
      property.toLowerCase() === field.toLowerCase() || column.name.toLowerCase() === field.toLowerCase());
    if (claimed.has(name) || !compatibleProtectedStorage(columns) ||
        names.some(field => storage.includes(field) || keys.some(part => part.key === field) ||
          (!mirror.has(field) && hasPlainConflict(field))) || (legacy && protectedSourceMismatches(names, fields, columns).length) ||
        restored.some(field => {
          const col = columns[field];
          return !col || (fields[field].type === "text" ? "string" : fields[field].type) !== columnType(col) ||
            (fields[field].nullable && col.notNull) ||
            Object.values(columns).filter(other => other.name.toLowerCase()===col.name.toLowerCase()).length !== 1;
        })) {
      throw new Error("Protected table schema does not match its configuration");
    }
    claimed.add(name);
    entries.set(table, { columns, names, fields, mirror, legacy, keys, writer: createWriter({ fields: names, registry }, true) });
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
      const entry = entryFor(table), { keys, columns, names, fields, mirror, legacy:fromPlaintext, writer } = entry;
      const ids = keys.length === 1 && ["string", "number", "bigint"].includes(typeof id) ?
        { [keys[0].key]: id } : id;
      if (typeof db.update !== "function" || typeof db.select !== "function" || !keys.length ||
          !ids || typeof ids !== "object" || Reflect.ownKeys(ids).length !== keys.length ||
          keys.some(({ key, column }) => !Object.hasOwn(ids, key) || !validKeyValue(column, ids[key]))) {
        throw new TypeError("Protected updates need all primary key values");
      }
      const { plain, protectedValues } = splitValues(entry, values, true);
      const touched = Object.keys(protectedValues).length;
      if (!touched && !Object.keys(plain).length) throw new TypeError("No values to update");
      const match = keyMatch(keys, ids);
      // Do not modify multiple rows even if the actual DB does not match the declared key.
      const target = and(match, sql`(${db.select({ n: sql`count(*)` }).from(table).where(match)}) = 1`);
      if (!touched) {
        const [updated] = await db.update(table).set({ ...plain }).where(target).returning({ key: keys[0].column });
        return updated ? { status: "updated" } : { status: "not-found" };
      }
      const selected = { protectedRecordId: columns.protectedRecordId, raw: sql`${columns.protectedDetails}` };
      const guardPlain = fromPlaintext ? names : Object.keys(protectedValues).filter(name => mirror.has(name));
      if (guardPlain.length) {
        selected.legacy = Object.fromEntries(guardPlain.map(name => [name, columns[name]]));
        selected.invalidLegacy = sql`case when ${or(...guardPlain.map(name => invalidColumnValue(columns[name])))} then 1 else 0 end`;
      }
      const [current] = await db.select(selected).from(table).where(match).limit(1);
      if (!current) return { status: "not-found" };
      if (current.invalidLegacy) throw new TypeError("Unsupported existing protected value");
      if ((current.raw === null) !== (current.protectedRecordId === null)) {
        throw new Error("Incomplete protected record");
      }
      const previous = current.raw === null ? null : parseProtectedPayload(JSON.parse(current.raw));
      if (!previous && mirror.size && !fromPlaintext) throw new Error("Backfill the protected row before editing it");
      if (!previous && fromPlaintext) {
        for (const name of names) if (!Object.hasOwn(protectedValues, name)) {
          if (!valueMatchesField(fields[name], current.legacy[name])) throw new TypeError("Unsupported existing protected value: " + name);
          protectedValues[name] = current.legacy[name];
        }
      }
      // Preserve the row identity, untouched ciphertext and any old grouped envelope.
      const recordId = current.protectedRecordId ?? crypto.randomUUID();
      const changed = await writer(recordId, protectedValues, !!previous);
      const legacy = previous?.format === fieldFormat ? previous.legacy : previous;
      const envelope = { format: fieldFormat,
        fields: { ...(previous?.format === fieldFormat ? previous.fields : {}), ...changed.fields },
        ...(legacy ? { legacy } : {}) };
      const samePayload = current.raw === null ? isNull(columns.protectedDetails) : sql`${columns.protectedDetails} = ${current.raw}`;
      const [updated] = await db.update(table)
        .set({ ...plain, protectedRecordId: recordId, protectedDetails: envelope })
        .where(and(target, sameColumnValue(columns.protectedRecordId, current.protectedRecordId), samePayload,
          ...guardPlain.map(name => sameColumnValue(columns[name], current.legacy[name]))))
        .returning({ key: keys[0].column });
      return updated ? { status: "updated", recordId } : { status: "conflict" };
    },
  });
}
