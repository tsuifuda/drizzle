import type { ProtectionConfig } from "./fields.mjs";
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
  previous: ProtectionConfig;
  desired: ProtectionConfig;
  countRows(change: ProtectionChange): Promise<ProtectionRowCounts> | ProtectionRowCounts;
}): Promise<{ mode: "dry-run"; totalRows: number; changes: Array<ProtectionChange & ProtectionRowCounts & {
  affectedRows: number;
  requiresAuthorizedDevice: boolean;
}> }>;


type BackfillDb = Pick<import("drizzle-orm/d1").DrizzleD1Database, "select"> |
  Pick<import("drizzle-orm/sqlite-proxy").SqliteRemoteDatabase, "select">;
export function createPlaintextMigration<const Config extends ProtectionConfig>(options: {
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
    | { state: "blocked"; reason: "primary-key-mismatch" | "storage-schema-mismatch" | "source-db-schema-mismatch" | "incomplete" | "invalid-plaintext" | "changed" | "read" | "encrypt" | "save" }
  )>;
}>;


type VerificationCursor = Record<string, string | number | bigint>;
export function createMigrationVerifier<const Config extends ProtectionConfig>(options: {
  db: BackfillDb;
  schema: Record<string, unknown>;
  protection: Config;
  table: Extract<keyof Config, string>;
}): Readonly<{
  inspect(): Promise<{ table: string; notNull: boolean }>;
  runBatch(options?: { cursor?: VerificationCursor | null; limit?: number }): Promise<{
    rows: number; pending: number; incomplete: number; malformed: number; legacyRows: number;
    done: boolean; cursor: VerificationCursor | null;
  }>;
}>;

export type MigrationDraft = {
  version: 1;
  kind: "cutover" | "cleanup";
  protection: string;
  before: string;
  after: string;
  statements: readonly string[];
};
export function migrationDraftDigest(draft: MigrationDraft): Promise<string>;
export function runCutoverJob(settings: {
  db: BackfillDb;
  schema: Record<string, unknown>;
  protection: ProtectionConfig;
  identifyTarget(): string | Promise<string>;
  applyCutover?(operation: { statements: string[]; target: string; reviewedSha256: string }): Promise<unknown>;
}, options: { draft: MigrationDraft; reviewedSha256: string; expectedTarget: string }): Promise<{
  state: "done" | "blocked";
  stage: "target-check" | "draft-check" | "preflight" | "apply" | "postcheck";
  applied: "not-started" | "already-applied" | "unknown" | "reported-applied" | "confirmed";
  target: string | null;
  reason?: string;
}>;

export function draftProtectionFromSchema(options: {
  schema: Record<string, unknown>;
  fields: Record<string, readonly [string, ...string[]]>;
}): ProtectionConfig;
