/** A field list that can be shared between the write server and the browser. */
export function defineProtectedFields(...names) {
  if (names.length === 0 || new Set(names).size !== names.length ||
    names.some(name => typeof name !== "string" || !/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(name) ||
      ["constructor", "prototype"].includes(name))) {
    throw new TypeError("Invalid protected field names");
  }
  return Object.freeze([...names]);
}

const transitionTables = new WeakMap();
export const legacyPlaintextTables = config => transitionTables.get(config) ?? [];

/** A browser-safe map from actual SQL table names to protected field lists. */
export function defineProtection(tables, { mirrorLegacyPlaintext = [] } = {}) {
  if (!tables || Object.getPrototypeOf(tables) !== Object.prototype &&
      Object.getPrototypeOf(tables) !== null || Reflect.ownKeys(tables).length === 0) {
    throw new TypeError("Invalid protection configuration");
  }
  const config = Object.create(null);
  for (const table of Reflect.ownKeys(tables)) {
    if (typeof table !== "string" || !/^[a-zA-Z_][a-zA-Z0-9_]{0,63}$/.test(table) ||
        ["__proto__", "constructor", "prototype"].includes(table) || !Array.isArray(tables[table])) {
      throw new TypeError("Invalid table in protection configuration");
    }
    config[table] = defineProtectedFields(...tables[table]);
  }
  if (!Array.isArray(mirrorLegacyPlaintext) || new Set(mirrorLegacyPlaintext).size !== mirrorLegacyPlaintext.length ||
      mirrorLegacyPlaintext.some(name => typeof name !== "string" || !Object.hasOwn(config, name))) {
    throw new TypeError("Invalid legacy plaintext migration table");
  }
  transitionTables.set(config, Object.freeze([...mirrorLegacyPlaintext]));
  return Object.freeze(config);
}
