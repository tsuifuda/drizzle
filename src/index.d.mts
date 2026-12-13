import type { ProtectedFieldValue, ProtectionConfig as Config } from "./fields.mjs";
import type { ConvertCustomConfig, SQLiteCustomColumnBuilder } from "drizzle-orm/sqlite-core";

export interface ProtectedEnvelope {
  format: "pv-threshold-p256-hpke-v1";
  enc: string;
  ct: string;
}
export type ProtectedValue = string | number | boolean | null;
export interface ProtectedFieldPayload {
  format: "tsuifuda-fields-v2";
  fields: Record<string, { recordId: string; envelope: ProtectedEnvelope } | null>;
  legacy?: ProtectedEnvelope;
}
export type ProtectedPayload = ProtectedEnvelope | ProtectedFieldPayload;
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

export function createProtectedPayloadWriter<const Names extends readonly string[]>(options: {
  sealThresholdRecord?(publicKey: string, recordId: string, plaintext: string): Promise<ProtectedEnvelope>;
  registry: ProtectedRegistry;
  fields: Names;
}): (recordId: string, values: Record<Names[number], ProtectedValue>) => Promise<ProtectedFieldPayload>;

type ProtectedIdBuilder = import("drizzle-orm/sqlite-core").SQLiteTextBuilderInitial<"protected_record_id", [string, ...string[]]>;
type ProtectedDetailsBuilder = SQLiteCustomColumnBuilder<
  ConvertCustomConfig<"protected_details", { data: ProtectedPayload; driverData: string }>
>;
export function protectedColumns(options?: { nullable?: true }): {
  protectedRecordId: ProtectedIdBuilder;
  protectedDetails: ProtectedDetailsBuilder;
};
export function protectedColumns(options: { nullable: false }): {
  protectedRecordId: import("drizzle-orm/column-builder").NotNull<ProtectedIdBuilder>;
  protectedDetails: import("drizzle-orm/column-builder").NotNull<ProtectedDetailsBuilder>;
};

type SQLiteTable = import("drizzle-orm/sqlite-core").SQLiteTable;
type TableFields<T extends SQLiteTable, C extends Config> = C[Extract<T["_"]["name"], keyof C>];
type ProtectedNames<T extends SQLiteTable, C extends Config> = Extract<keyof TableFields<T, C>, string>;
type ProtectedInsert<T extends SQLiteTable, C extends Config, F extends TableFields<T, C> = TableFields<T, C>> =
  Omit<T["$inferInsert"], "protectedDetails" | "protectedRecordId" | ProtectedNames<T, C>> &
  { [K in keyof F as "default" extends keyof F[K] ? never : K]: ProtectedFieldValue<F[K]> } &
  { [K in keyof F as "default" extends keyof F[K] ? K : never]?: ProtectedFieldValue<F[K]> };
export function createProtectedStore<const C extends Config>(options: {
  db: { insert<T extends SQLiteTable>(table: T): { values(row: T["$inferInsert"]): PromiseLike<unknown> } };
  schema: Record<string, unknown>;
  protection: C;
  registry: ProtectedRegistry;
}): {
  save<T extends SQLiteTable & { _: { name: Extract<keyof C, string> } }>(
    table: T, values: ProtectedInsert<T, C>,
  ): Promise<{ recordId: string }>;
  update<T extends SQLiteTable & { _: { name: Extract<keyof C, string> } }>(
    table: T, id: string | number | bigint | Partial<Record<keyof T["$inferSelect"], string | number | bigint>>, values: Partial<ProtectedInsert<T, C>>,
  ): Promise<{ status: "updated"; recordId?: string } | { status: "not-found" | "conflict" }>;
};
