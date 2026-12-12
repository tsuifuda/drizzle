import type { ProtectedEnvelope } from "./index.mjs";

export function openProtectedFields<const Names extends readonly string[]>(
  session: { open(publicKey: string, recordId: string, envelope: ProtectedEnvelope): Promise<string> },
  sealed: { publicKey: string; recordId: string; envelope: ProtectedEnvelope },
  names: Names,
): Promise<Record<Names[number], string>>;
