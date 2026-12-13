#!/usr/bin/env node
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { planProtectedFieldsMigration } from "../src/migration.mjs";

const usage = "Usage: tsuifuda-drizzle migration preview [--dry-run] --config ./tsuifuda-migration.mjs [--json]";
async function main(args) {
  if (!args.length || args[0] === "--help" || args.includes("--help")) { console.log(usage); return; }
  if (args[0] !== "migration" || args[1] !== "preview") { console.error(usage); process.exitCode = 2; return; }
  let config, json = false, dryRun = false;
  for (let i = 2; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--json" && !json) json = true;
    else if (arg === "--dry-run" && !dryRun) dryRun = true;
    else if (arg === "--config" && !config && args[i + 1] && !args[i + 1].startsWith("-")) config = args[++i];
    else { console.error(usage); process.exitCode = 2; return; }
  }
  if (!config) { console.error(usage); process.exitCode = 2; return; }
  let plan;
  try {
    const { default: settings } = await import(pathToFileURL(resolve(config)).href);
    plan = await planProtectedFieldsMigration(settings);
  } catch {
    // Avoid exposing config values or data from driver error messages.
    console.error("Could not preview the encryption changes. Check the snapshots and the read-only row counter.");
    process.exitCode = 1;
    return;
  }
  if (json) { console.log(JSON.stringify(plan, null, 2)); return; }
  console.log("Encryption settings change preview (read-only)");
  console.log(plan.totalRows + " affected row(s). No changes were written.");
  if (!plan.changes.length) console.log("No changes to protected fields.");
  const labels = { encrypt: "Encrypt existing plaintext", decrypt: "Remove encryption", reconfigure: "Change encrypted fields" };
  for (const change of plan.changes) {
    console.log(change.table + " — " + labels[change.kind] + ": " + change.affectedRows + " row(s)");
    if (change.added.length) console.log("  Add protection: " + change.added.join(", "));
    if (change.removed.length) console.log("  Remove protection: " + change.removed.join(", "));
    console.log("  Plaintext rows: " + change.plainRows + "; previously encrypted rows: " + change.encryptedRows);
    if (change.requiresAuthorizedDevice) console.log("  Opening existing ciphertext requires an authorized device.");
  }
}
await main(process.argv.slice(2));
