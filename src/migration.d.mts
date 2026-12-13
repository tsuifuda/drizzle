import type { ProtectedPayload } from "./index.mjs";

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

export function migrateProtectedFieldsBatch<Values extends Record<string, string>, Payload extends ProtectedPayload>(options: {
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
