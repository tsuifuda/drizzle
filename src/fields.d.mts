export function defineProtectedFields<const Names extends readonly [string, ...string[]]>(
  ...names: Names
): Readonly<Names>;
