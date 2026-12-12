import type { ProtectedEnvelope } from "./index.mjs";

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

export function migrateProtectedFieldsBatch<Values extends Record<string, string>>(options: {
  read(params: { after: string | null; limit: number }): Promise<readonly {
    id: string;
    revision: MigrationRevision;
    values: Values;
  }[]>;
  save(patch: { id: string; revision: MigrationRevision; recordId: string; envelope: ProtectedEnvelope }):
    Promise<"saved" | "already-migrated" | "changed">;
  writer(recordId: string, values: Values): Promise<ProtectedEnvelope>;
  cursor?: string | null;
  limit?: number;
}): Promise<MigrationResult>;
