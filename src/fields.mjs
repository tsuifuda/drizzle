/** A field list that can be shared between the write server and the browser. */
export function defineProtectedFields(...names) {
  if (names.length === 0 || new Set(names).size !== names.length ||
    names.some(name => typeof name !== "string" || !/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(name) ||
      ["constructor", "prototype"].includes(name))) {
    throw new TypeError("Invalid protected field names");
  }
  return Object.freeze([...names]);
}
