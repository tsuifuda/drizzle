import type { SQL } from "drizzle-orm";
import type { ProtectionConfig } from "./fields.mjs";

type Select = Pick<import("drizzle-orm/d1").DrizzleD1Database,"select"> |
  Pick<import("drizzle-orm/sqlite-proxy").SqliteRemoteDatabase,"select">;
type Update = Pick<import("drizzle-orm/d1").DrizzleD1Database,"update"> |
  Pick<import("drizzle-orm/sqlite-proxy").SqliteRemoteDatabase,"update">;
type RestorationSettings = {
  db: Select;
  schema: Record<string, unknown>;
  protection: ProtectionConfig;
  table: string;
  fields: readonly [string, ...string[]];
};
export function draftUnprotection(settings: RestorationSettings): Promise<{
  table: string;
  targets: { field: string; column: string; type: "text" | "integer" | "boolean"; nullable: boolean }[];
  existing: string[];
  statements: string[];
}>;
type Actor = { subject: string; deviceId: string };
export function createUnprotectionHandler<A extends Actor>(settings: RestorationSettings & {
  db: Select & Update;
  publicKey: string;
  origin: string;
  path?: string;
  authKey: CryptoKey;
  campaign: string;
  authorize(request: Request, input: { action: "preview" | "next" | "write" | "audit" | "recheck" | "compare" | "repair" | "resume-row"; table: string; fields: string[] }): A | null | Promise<A | null>;
  authorizeComparison?(request: Request, actor: A): boolean | Promise<boolean>;
  authorizeRepair?(request: Request, input: { actor: A; table: string; ids: Record<string,string|number>; recordId: string; fields: string[] }): boolean | Promise<boolean>;
  authorizeRepairDetail?(request: Request, input: { actor: A; table: string; ids: Record<string,string|number>; recordId: string; fields: string[] }): boolean | Promise<boolean>;
  authorizeRow(request: Request, input: { actor: A; table: string; ids: Record<string,string|number>; recordId: string | null }): boolean | Promise<boolean>;
  scope(actor: A): SQL;
}): (request: Request) => Promise<Response>;

/** Trusted post-cutover job, never a public route. Without apply, the batch is read-only. */
export function createUnprotectionCleanup(settings: RestorationSettings & {
  db: Select & Update;
  nextProtection: ProtectionConfig;
  scope: SQL;
}): {
  runBatch(options?: {
    cursor?: Record<string,string|number> | null;
    limit?: number;
    apply?: boolean;
    confirmedCutover?: boolean;
  }): Promise<{ scanned: number; eligible: number; removed: number; conflicts: number; legacy: number;
    cursor: Record<string,string|number> | null }>;
};
