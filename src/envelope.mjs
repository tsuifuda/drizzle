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
