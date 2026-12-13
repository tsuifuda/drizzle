import type { ProtectedEnvelope, ProtectedPayload, ProtectedValue } from "./index.mjs";

type OpenSession = { open(publicKey: string, recordId: string, envelope: ProtectedEnvelope): Promise<string> };

export function openProtectedFields<const Names extends readonly string[]>(
  session: OpenSession,
  sealed: { publicKey: string; recordId: string; envelope: ProtectedEnvelope },
  names: Names,
): Promise<Record<Names[number], string>>;
export function openProtectedFields<const Names extends readonly string[]>(
  session: OpenSession,
  sealed: { publicKey: string; recordId: string; envelope: ProtectedPayload },
  names: Names,
): Promise<Record<Names[number], ProtectedValue>>;

export function createProtectedRowReader<const Names extends readonly string[], Row extends object = object>(
  fields: Names,
  options?: { envelope?: string; recordId?: string | ((row: Row) => string) },
): Readonly<{
  /** Whether this response contains the configured ciphertext, not an authorization check. */
  has(row: Row | null | undefined): boolean;
  /** Pass a key explicitly for lists that return it once outside the rows. */
  open(session: OpenSession, row: Row, publicKey?: string): Promise<Record<Names[number], ProtectedValue>>;
}>;

type ComparisonKey = string | number | bigint;
export function compareMigrationRows<Before extends object, After extends object, const Names extends readonly string[]>(options: {
  before: Iterable<Before> | AsyncIterable<Before>;
  after: Iterable<After> | AsyncIterable<After>;
  fields: Names;
  keyOf(row: Before | After): ComparisonKey | readonly ComparisonKey[];
  open(row: After): Promise<Partial<Record<Names[number], ProtectedValue>>>;
  maxRows?: number;
}): Promise<{
  ok: boolean; expected: number; actual: number; matched: number; missing: number; extra: number;
  duplicates: number; decryptFailed: number; mismatches: Record<Names[number], number>;
}>;
