import type { ConvertCustomConfig, SQLiteCustomColumnBuilder } from "drizzle-orm/sqlite-core";

export interface ProtectedEnvelope {
  format: "pv-threshold-p256-hpke-v1";
  enc: string;
  ct: string;
}
export interface ProtectedRegistry {
  configuration(): Promise<null | { vaultId: string; publicKey: string }>;
  register(value: { vaultId: string; recordId: string; enc: string }): Promise<boolean>;
}
export function protectedFieldsColumn<Name extends string = "">(name?: Name): SQLiteCustomColumnBuilder<
  ConvertCustomConfig<Name, { data: ProtectedEnvelope; driverData: string }>
>;
export function createProtectedFieldsWriter<const Names extends readonly string[]>(options: {
  sealThresholdRecord?(publicKey: string, recordId: string, plaintext: string): Promise<ProtectedEnvelope>;
  registry: ProtectedRegistry;
  fields: Names;
}): (recordId: string, values: Record<Names[number], string>) => Promise<ProtectedEnvelope>;

export function protectedColumns(): {
  protectedRecordId: import("drizzle-orm/column-builder").NotNull<
    import("drizzle-orm/sqlite-core").SQLiteTextBuilderInitial<"protected_record_id", [string, ...string[]]>
  >;
  protectedDetails: import("drizzle-orm/column-builder").NotNull<SQLiteCustomColumnBuilder<
    ConvertCustomConfig<"protected_details", { data: ProtectedEnvelope; driverData: string }>
  >>;
};

type SQLiteTable = import("drizzle-orm/sqlite-core").SQLiteTable;
type Config = Record<string, readonly [string, ...string[]]>;
type ProtectedInsert<T extends SQLiteTable, C extends Config> =
  Omit<T["$inferInsert"], "protectedDetails" | "protectedRecordId"> &
  Record<C[Extract<T["_"]["name"], keyof C>][number], string>;
export function createProtectedStore<const C extends Config>(options: {
  db: { insert<T extends SQLiteTable>(table: T): { values(row: T["$inferInsert"]): PromiseLike<unknown> } };
  schema: Record<string, unknown>;
  protection: C;
  registry: ProtectedRegistry;
}): {
  save<T extends SQLiteTable & { _: { name: Extract<keyof C, string> } }>(
    table: T, values: ProtectedInsert<T, C>,
  ): Promise<{ recordId: string }>;
};
