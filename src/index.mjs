import { sealThresholdRecord as sdkSealThresholdRecord } from "@tsuifuda/sdk/threshold";
import { getTableColumns, getTableName, is } from "drizzle-orm";
import { customType, SQLiteTable, text } from "drizzle-orm/sqlite-core";
import { defineProtectedFields, defineProtection } from "./fields.mjs";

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

/** Fixed storage columns, independent of which logical fields are protected. */
export function protectedColumns() {
  return {
    protectedRecordId: text("protected_record_id").notNull().unique(),
    protectedDetails: protectedFieldsColumn("protected_details").notNull(),
  };
}

const storage = ["protectedRecordId", "protectedDetails"];
const probe = { format: "pv-threshold-p256-hpke-v1", enc: "04" + "00".repeat(64), ct: "00".repeat(16) };
function compatibleColumns(columns) {
  const { protectedRecordId, protectedDetails } = columns;
  if (!protectedRecordId?.notNull || protectedRecordId.dataType !== "string" || !protectedDetails?.notNull) return false;
  try {
    return protectedDetails.mapToDriverValue(probe) === encodeEnvelope(probe) &&
      encodeEnvelope(protectedDetails.mapFromDriverValue(encodeEnvelope(probe))) === encodeEnvelope(probe);
  } catch { return false; }
}

/**
 * Insert through ordinary Drizzle while keeping configured plaintext out of the SQL
 * values. Using raw Drizzle writes for protected rows is outside this helper.
 */
export function createProtectedStore({ db, schema, protection, registry } = {}) {
  if (typeof db?.insert !== "function" || !schema || typeof schema !== "object") {
    throw new TypeError("A Drizzle database and schema are required");
  }
  const config = defineProtection(protection);
  const entries = new Map(), claimed = new Set();
  for (const table of new Set(Object.values(schema))) {
    if (!is(table, SQLiteTable)) continue;
    const name = getTableName(table), columns = getTableColumns(table), names = config[name];
    if (!names) {
      if (storage.some(key => Object.hasOwn(columns, key))) throw new Error("Protected table is missing from the configuration");
      continue;
    }
    if (claimed.has(name) || !compatibleColumns(columns) ||
        names.some(key => storage.includes(key) || Object.hasOwn(columns, key) ||
          Object.entries(columns).some(([property, column]) =>
            property.toLowerCase() === key.toLowerCase() || column.name.toLowerCase() === key.toLowerCase()))) {
      throw new Error("Protected table schema does not match its configuration");
    }
    claimed.add(name);
    entries.set(table, { columns, names, writer: createProtectedFieldsWriter({ fields: names, registry }) });
  }
  if (claimed.size !== Object.keys(config).length) throw new Error("Configured protected table was not found in the schema");

  return Object.freeze({
    async save(table, values) {
      const entry = entries.get(table);
      if (!entry) throw new Error("Table is not configured for protected writes");
      if (!values || (Object.getPrototypeOf(values) !== Object.prototype && Object.getPrototypeOf(values) !== null)) {
        throw new TypeError("Insert values must be a plain object");
      }
      const { columns, names, writer } = entry;
      const plain = Object.create(null), protectedValues = Object.create(null);
      for (const key of Reflect.ownKeys(values)) {
        const descriptor = Object.getOwnPropertyDescriptor(values, key);
        if (typeof key !== "string" || !Object.hasOwn(descriptor, "value") || storage.includes(key)) {
          throw new TypeError("Invalid field for protected insert");
        }
        if (names.includes(key)) protectedValues[key] = descriptor.value;
        else if (Object.hasOwn(columns, key)) plain[key] = descriptor.value;
        else throw new TypeError("Unknown field for protected insert");
      }
      for (const [key, column] of Object.entries(columns)) {
        if (!storage.includes(key) && column.notNull &&
            (plain[key] === null || (plain[key] === undefined && !column.hasDefault && !column.generated))) {
          throw new TypeError("Required Drizzle field is missing");
        }
      }
      const recordId = crypto.randomUUID();
      const envelope = await writer(recordId, protectedValues);
      await db.insert(table).values({ ...plain, protectedRecordId: recordId, protectedDetails: envelope });
      return { recordId };
    },
  });
}
