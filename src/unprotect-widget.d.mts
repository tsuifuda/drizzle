import type { ProtectedEnvelope } from "./index.mjs";

type Session = { open(publicKey: string, recordId: string, envelope: ProtectedEnvelope): Promise<string>; close?(): void };
export interface UnprotectWidget extends HTMLElement {
  configure(options: ({
    endpoint: string;
    tables?: never;
  } | { endpoint?: never; tables: readonly { endpoint: string; label?: string }[] }) & {
    prepareUnlock(): Promise<() => Promise<Session>>;
    language?: "en" | "ja";
    styleNonce?: string;
  }): Promise<void>;
}
export function registerUnprotectWidget(): void;
declare global {
  interface HTMLElementTagNameMap { "tsuifuda-unprotect": UnprotectWidget }
}
