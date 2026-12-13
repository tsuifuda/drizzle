import { protectedValueType } from "./envelope.mjs";

/** A field list that can be shared between the write server and the browser. */
export function defineProtectedFields(...names) {
  if (names.length === 0 || new Set(names).size !== names.length ||
    names.some(name => typeof name !== "string" || !/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(name) ||
      ["constructor", "prototype"].includes(name))) {
    throw new TypeError("Invalid protected field names");
  }
  return Object.freeze([...names]);
}

const transitionTables = new WeakMap(), restorationFields = new WeakMap();
export const legacyPlaintextTables = config => transitionTables.get(config) ?? [];
export const mirroredRestorationFields = (config, table) => restorationFields.get(config)?.[table] ?? [];

const plainObject = value => value && typeof value === "object" &&
  [Object.prototype, null].includes(Object.getPrototypeOf(value));
export const valueMatchesField = (field, value) => value === null ? field.nullable :
  protectedValueType(value) === (field.type === "text" ? "string" : field.type);
/** A browser-safe map from actual SQL table names to typed protected fields. */
export function defineProtection(tables, { mirrorLegacyPlaintext = [], mirrorRestoredFields = {} } = {}) {
  if (!tables || Object.getPrototypeOf(tables) !== Object.prototype &&
      Object.getPrototypeOf(tables) !== null || Reflect.ownKeys(tables).length === 0) {
    throw new TypeError("Invalid protection configuration");
  }
  const config = Object.create(null);
  for (const table of Reflect.ownKeys(tables)) {
    if (typeof table !== "string" || !/^[a-zA-Z_][a-zA-Z0-9_]{0,63}$/.test(table) ||
        ["__proto__", "constructor", "prototype"].includes(table) || !plainObject(tables[table])) {
      throw new TypeError("Invalid table in protection configuration");
    }
    const fields = tables[table];
    const checked = Object.create(null);
    for (const field of defineProtectedFields(...Reflect.ownKeys(fields))) {
      const spec = fields[field], supported = ["type", "nullable", "default"];
      if (!plainObject(spec) || Reflect.ownKeys(spec).some(key => !supported.includes(key)) ||
          !Object.hasOwn(spec, "type") || !["text", "integer", "boolean"].includes(spec.type) ||
          !Object.hasOwn(spec, "nullable") || typeof spec.nullable !== "boolean" ||
          (Object.hasOwn(spec, "default") && !valueMatchesField(spec, spec.default))) {
        throw new TypeError("Invalid protected field definition: " + table + "." + field);
      }
      checked[field] = Object.freeze({ type: spec.type, nullable: spec.nullable,
        ...(Object.hasOwn(spec, "default") ? { default: spec.default } : {}) });
    }
    config[table] = Object.freeze(checked);
  }
  if (!Array.isArray(mirrorLegacyPlaintext) || new Set(mirrorLegacyPlaintext).size !== mirrorLegacyPlaintext.length ||
      mirrorLegacyPlaintext.some(name => typeof name !== "string" || !Object.hasOwn(config, name))) {
    throw new TypeError("Invalid legacy plaintext migration table");
  }
  if (!plainObject(mirrorRestoredFields)) throw new TypeError("Invalid restoration mirror configuration");
  const restoration = Object.create(null);
  for (const table of Reflect.ownKeys(mirrorRestoredFields)) {
    const fields = mirrorRestoredFields[table];
    if (typeof table !== "string" || !Object.hasOwn(config,table) || mirrorLegacyPlaintext.includes(table) ||
        !Array.isArray(fields)) throw new TypeError("Invalid restoration mirror table");
    const names = defineProtectedFields(...fields);
    if (names.some(name => !Object.hasOwn(config[table],name))) throw new TypeError("Unknown restoration mirror field");
    restoration[table] = names;
  }
  restorationFields.set(config,Object.freeze(restoration));
  transitionTables.set(config, Object.freeze([...mirrorLegacyPlaintext]));
  return Object.freeze(config);
}
