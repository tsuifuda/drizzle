const envelopeFormat = "pv-threshold-p256-hpke-v1";
export function parseEnvelope(value) {
  if (!value || value.format !== envelopeFormat ||
    typeof value.enc !== "string" || !/^04[0-9a-f]{128}$/.test(value.enc) ||
    typeof value.ct !== "string" || value.ct.length < 32 || value.ct.length > 2 * 1024 * 1024 ||
    value.ct.length % 2 || !/^[0-9a-f]+$/.test(value.ct)) {
    throw new TypeError("Expected a Tsuifuda encrypted record");
  }
  return { format: value.format, enc: value.enc, ct: value.ct };
}

export const fieldFormat = "tsuifuda-fields-v2";
const validId = value => typeof value === "string" && /^[a-zA-Z0-9_.-]{1,128}$/.test(value);
function isObject(value) {
  return value && typeof value === "object" && (Object.getPrototypeOf(value) === Object.prototype ||
    Object.getPrototypeOf(value) === null);
}
export function parseProtectedPayload(value) {
  if (value?.format !== fieldFormat) return parseEnvelope(value);
  if (!isObject(value) || !isObject(value.fields) || !Object.keys(value.fields).length) {
    throw new TypeError("Expected Tsuifuda encrypted fields");
  }
  const ids = new Set();
  const fields = Object.fromEntries(Object.entries(value.fields).map(([name, part]) => {
    if (!/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(name) || ["constructor", "prototype"].includes(name)) {
      throw new TypeError("Invalid encrypted field");
    }
    if (part === null) return [name, null];
    if (!isObject(part) || !validId(part.recordId) || ids.has(part.recordId)) {
      throw new TypeError("Invalid encrypted field");
    }
    ids.add(part.recordId);
    return [name, { recordId: part.recordId, envelope: parseEnvelope(part.envelope) }];
  }));
  return { format: fieldFormat, fields, ...(Object.hasOwn(value, "legacy") ? { legacy: parseEnvelope(value.legacy) } : {}) };
}

export function protectedValueType(value) {
  if (typeof value === "string" || typeof value === "boolean") return typeof value;
  if (Number.isSafeInteger(value) && !Object.is(value, -0)) return "integer";
}
