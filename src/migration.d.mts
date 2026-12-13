import type { ProtectedPayload, ProtectedRegistry, ProtectedValue } from "./index.mjs";

export type MigrationRevision = string | number;
export type MigrationResult = {
  cursor: string | null;
  migrated: number;
  skipped: number;
} & (
  | { state: "done" | "more" }
  | { state: "blocked"; blocked: {
    id: string | null;
    reason: "read" | "invalid-batch" | "encrypt" | "save" | "changed";
  } }
);

export function migrateProtectedFieldsBatch<Values extends Record<string, ProtectedValue>, Payload extends ProtectedPayload>(options: {
  read(params: { after: string | null; limit: number }): Promise<readonly {
    id: string;
    revision: MigrationRevision;
    values: Values;
  }[]>;
  save(patch: { id: string; revision: MigrationRevision; recordId: string; envelope: Payload }):
    Promise<"saved" | "already-migrated" | "changed">;
  writer(recordId: string, values: Values): Promise<Payload>;
  cursor?: string | null;
  limit?: number;
}): Promise<MigrationResult>;

export type ProtectionChange = {
  readonly table: string;
  readonly kind: "encrypt" | "decrypt" | "reconfigure";
  readonly currentFields: readonly string[];
  readonly nextFields: readonly string[];
  readonly added: readonly string[];
  readonly removed: readonly string[];
};
export type ProtectionRowCounts = { plainRows: number; encryptedRows: number };
export function planProtectedFieldsMigration(options: {
  previous: Record<string, readonly [string, ...string[]]>;
  desired: Record<string, readonly [string, ...string[]]>;
  countRows(change: ProtectionChange): Promise<ProtectionRowCounts> | ProtectionRowCounts;
}): Promise<{ mode: "dry-run"; totalRows: number; changes: Array<ProtectionChange & ProtectionRowCounts & {
  affectedRows: number;
  requiresAuthorizedDevice: boolean;
}> }>;


type BackfillDb = Pick<import("drizzle-orm/d1").DrizzleD1Database, "select"> |
  Pick<import("drizzle-orm/sqlite-proxy").SqliteRemoteDatabase, "select">;
export function createPlaintextMigration<const Config extends Record<string, readonly [string, ...string[]]>>(options: {
  db: BackfillDb;
  schema: Record<string, unknown>;
  protection: Config;
  table: Extract<keyof Config, string>;
  registry?: ProtectedRegistry;
}): Readonly<{
  preview(): Promise<{ table: string; fields: string[]; pending: number; incomplete: number; invalidPlaintext: number; invalidFields?: string[];
    warnings?: { field: string; type: "integer" | "boolean"; rows: number }[] }>;
  runBatch(options?: { limit?: number }): Promise<{ migrated: number; skipped: number } & (
    | { state: "done" | "more" }
    | { state: "blocked"; reason: "primary-key-mismatch" | "storage-schema-mismatch" | "incomplete" | "invalid-plaintext" | "changed" | "read" | "encrypt" | "save" }
  )>;
}>;
