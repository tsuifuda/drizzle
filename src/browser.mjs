import { defineProtectedFields } from "./fields.mjs";
import { fieldFormat, parseProtectedPayload, protectedValueType } from "./envelope.mjs";

/** Use only with an already authorized, short-lived SDK session in the browser. */
export async function openProtectedFields(session, { publicKey, recordId, envelope }, names) {
  const requested = defineProtectedFields(...names);
  const payload = parseProtectedPayload(envelope);
  if (payload.format === fieldFormat) {
    const fields = [];
    let legacy;
    for (const key of requested) {
      if (Object.hasOwn(payload.fields, key)) {
        const part = payload.fields[key];
        if (part === null) { fields.push([key, null]); continue; }
        const item = JSON.parse(await session.open(publicKey, part.recordId, part.envelope));
        if (!item || item.rowId !== recordId || item.field !== key ||
            (Object.hasOwn(item, "type") ? !protectedValueType(item.value) || item.type !== protectedValueType(item.value) :
              typeof item.value !== "string")) {
          throw new Error("Unexpected protected field identity");
        }
        fields.push([key, item.value]);
      } else {
        if (!payload.legacy) throw new Error("Requested protected field is not available: " + key);
        legacy ??= JSON.parse(await session.open(publicKey, recordId, payload.legacy));
        if (!legacy || Object.getPrototypeOf(legacy) !== Object.prototype ||
          !Object.hasOwn(legacy, key) || typeof legacy[key] !== "string") throw new Error("Unexpected protected fields");
        fields.push([key, legacy[key]]);
      }
    }
    return Object.fromEntries(fields);
  }
  const value = JSON.parse(await session.open(publicKey, recordId, payload));
  if (!value || Object.getPrototypeOf(value) !== Object.prototype ||
    requested.some(key => !Object.hasOwn(value, key) || typeof value[key] !== "string")) {
    throw new Error("Unexpected protected fields");
  }
  return Object.fromEntries(requested.map(key => [key, value[key]]));
}

/** Configure transport column names once per view; the caller controls authorization and session lifetime. */
export function createProtectedRowReader(fields, {
  envelope = "protectedDetails",
  recordId = "protectedRecordId",
} = {}) {
  const names = defineProtectedFields(...fields);
  if (typeof envelope !== "string" || !envelope ||
      !((typeof recordId === "string" && recordId) || typeof recordId === "function")) {
    throw new TypeError("Invalid protected row reader configuration");
  }
  const has = row => row != null && Object.hasOwn(row, envelope) && row[envelope] != null;
  return Object.freeze({
    has,
    async open(session, row, publicKey = row?.publicKey) {
      if (!has(row)) throw new Error("Protected row data is not available");
      const id = typeof recordId === "function" ? recordId(row) :
        Object.hasOwn(row, recordId) ? row[recordId] : undefined;
      if (typeof id !== "string" || !id || typeof publicKey !== "string" || !publicKey) {
        throw new TypeError("Protected row identity is missing");
      }
      return openProtectedFields(session, { publicKey, recordId: id, envelope: row[envelope] }, names);
    },
  });
}
