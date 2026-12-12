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
