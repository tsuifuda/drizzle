import { defineProtectedFields } from "./fields.mjs";

/** Use only with an already authorized, short-lived SDK session in the browser. */
export async function openProtectedFields(session, { publicKey, recordId, envelope }, names) {
  const requested = defineProtectedFields(...names);
  const value = JSON.parse(await session.open(publicKey, recordId, envelope));
  if (!value || Object.getPrototypeOf(value) !== Object.prototype ||
    Object.keys(value).length !== requested.length ||
    requested.some(key => !Object.hasOwn(value, key) || typeof value[key] !== "string")) {
    throw new Error("Unexpected protected fields");
  }
  return Object.fromEntries(requested.map(key => [key, value[key]]));
}
