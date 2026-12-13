export function defineProtectedFields<const Names extends readonly [string, ...string[]]>(
  ...names: Names
): Readonly<Names>;

type FieldOf<T extends "text" | "integer" | "boolean", V> =
  { readonly type: T } & (
    { readonly nullable: true; readonly default?: V | null } |
    { readonly nullable: false; readonly default?: V }
  );
export type ProtectedField = FieldOf<"text", string> | FieldOf<"integer", number> | FieldOf<"boolean", boolean>;
export type ProtectionConfig = Record<string, Record<string, ProtectedField>>;
export type ProtectedFieldValue<F extends ProtectedField> =
  (F extends { type: "text" } ? string : F extends { type: "integer" } ? number : boolean) |
  (true extends F["nullable"] ? null : never);

export function defineProtection<const Tables extends ProtectionConfig>(
  tables: Tables,
  options?: {
    mirrorLegacyPlaintext?: readonly Extract<keyof Tables, string>[];
    mirrorRestoredFields?: { readonly [Table in keyof Tables]?: readonly Extract<keyof Tables[Table], string>[] };
  },
): { readonly [Table in keyof Tables]: { readonly [Field in keyof Tables[Table]]: Readonly<Tables[Table][Field]> } };
