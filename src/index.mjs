import { sealThresholdRecord as sdkSealThresholdRecord } from "@tsuifuda/sdk/threshold";
import { customType } from "drizzle-orm/sqlite-core";
import { defineProtectedFields } from "./fields.mjs";

const envelopeFormat = "pv-threshold-p256-hpke-v1";
function parseEnvelope(value) {
  if (!value || value.format !== envelopeFormat ||
    typeof value.enc !== "string" || !/^04[0-9a-f]{128}$/.test(value.enc) ||
    typeof value.ct !== "string" || value.ct.length < 32 || value.ct.length > 2 * 1024 * 1024 ||
    value.ct.length % 2 || !/^[0-9a-f]+$/.test(value.ct)) {
    throw new TypeError("Expected a Tsuifuda encrypted record");
  }
  return { format: value.format, enc: value.enc, ct: value.ct };
}

/** SQLite/D1 column for the opaque SDK envelope. This never decrypts on read. */
export const protectedFieldsColumn = customType({
  dataType: () => "text",
  toDriver: value => JSON.stringify(parseEnvelope(value)),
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
