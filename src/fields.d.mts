export function defineProtectedFields<const Names extends readonly [string, ...string[]]>(
  ...names: Names
): Readonly<Names>;

export function defineProtection<const Tables extends Record<string, readonly [string, ...string[]]>>(
  tables: Tables,
): { readonly [Table in keyof Tables]: Readonly<Tables[Table]> };
