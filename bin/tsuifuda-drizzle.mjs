#!/usr/bin/env node
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { finishCommand, finishUsage } from "./cutover-command.mjs";
import { draftUnprotection } from "../src/unprotect.mjs";
import { defineProtection } from "../src/fields.mjs";
import { createMigrationVerifier, createPlaintextMigration, draftProtectionFromSchema, planProtectedFieldsMigration } from "../src/migration.mjs";

const usage = `Usage:
${finishUsage}
  tsuifuda-drizzle migration draft-protection --config FILE
  tsuifuda-drizzle migration draft-unprotect --config FILE
  tsuifuda-drizzle migration verify --config ./tsuifuda-migration.mjs [--table NAME] [--batch-size N] [--require-not-null] [--json]
  tsuifuda-drizzle migration preview [--dry-run] --config ./tsuifuda-migration.mjs [--table NAME] [--json]
  tsuifuda-drizzle migration encrypt --apply --config ./tsuifuda-migration.mjs [--table NAME] [--batch-size N] [--json]`;

async function main(args) {
  if (!args.length || args.includes("--help")) { console.log(usage); return; }
  const [category, command, ...flags] = args;
  if (category === "migration" && ["draft-cutover", "draft-cleanup", "cutover"].includes(command)) {
    return finishCommand(command, flags);
  }
  const input = new Map();
  const invalid = () => { console.error(usage); process.exitCode = 2; };
  if (category !== "migration" || !["preview", "encrypt", "verify", "draft-protection", "draft-unprotect"].includes(command)) return invalid();
  for (let i = 0; i < flags.length; i++) {
    const flag = flags[i];
    if (input.has(flag)) return invalid();
    if (["--json", "--dry-run", "--apply", "--require-not-null"].includes(flag)) input.set(flag, true);
    else if (["--config", "--table", "--batch-size"].includes(flag) && flags[i + 1] && !flags[i + 1].startsWith("-")) {
      input.set(flag, flags[++i]);
    } else return invalid();
  }
  const draftProtection = command === "draft-protection", draftRestore = command === "draft-unprotect";
  if ((draftProtection || draftRestore) && (input.size !== 1 || !input.has("--config"))) return invalid();
  const verify = command === "verify", apply = command === "encrypt", table = input.get("--table"), json = input.has("--json");
  const limit = Number(input.get("--batch-size") ?? (verify ? 100 : 25));
  if (!input.has("--config") || (!verify && input.has("--require-not-null")) || (apply && (!input.has("--apply") || input.has("--dry-run") ||
      !Number.isSafeInteger(limit) || limit < 1 || limit > 100)) ||
      (verify && (input.has("--apply") || input.has("--dry-run") || !Number.isSafeInteger(limit) || limit < 1 || limit > 1000)) ||
      (!apply && !verify && (input.has("--apply") || input.has("--batch-size")))) return invalid();
  let settings;
  try {
    ({ default: settings } = await import(pathToFileURL(resolve(input.get("--config"))).href));
    if (draftRestore) {
      console.error("Review only. Do not apply automatically; this prepares columns for plaintext.");
      console.log(JSON.stringify(await draftUnprotection(settings),null,2));
      return;
    }
    if (draftProtection) {
      console.log(JSON.stringify(draftProtectionFromSchema(settings), null, 2));
      return;
    }
    if (verify) {
      await verifyStorage(settings, { table, limit, json, requireNotNull: input.has("--require-not-null") });
      return;
    }
    if (apply || table || settings?.protection) {
      await backfill(settings, { apply, table, json, limit });
      return;
    }
    printSettingsPlan(await planProtectedFieldsMigration(settings), json);
  } catch {
    // Driver errors may include query parameters. Do not print them.
    console.error(draftRestore ? "Could not draft restoration columns. Check the protected and destination schema." :
      draftProtection ? "Could not draft typed protection. Check the supplied schema and field list." :
      table || apply || verify ? "Could not check or backfill the table. Check the database connection, schema and migration configuration." :
      "Could not preview the encryption changes. Check the snapshots and the read-only row counter.");
    process.exitCode = 1;
  } finally {
    try { await settings?.close?.(); }
    catch { console.error("Could not close the migration database connection."); process.exitCode = 1; }
  }
}
async function verifyStorage(settings, { table, json, limit, requireNotNull }) {
  const all = Object.keys(defineProtection(settings?.protection)).sort();
  if (table && !all.includes(table)) {
    console.error("The requested table is not in the migration protection configuration.");
    process.exitCode = 1;
    return;
  }
  const tables = [];
  for (const name of table ? [table] : all) {
    try {
      const verifier = createMigrationVerifier({ ...settings, table: name });
      const { notNull } = await verifier.inspect();
      const counts = { rows: 0, pending: 0, incomplete: 0, malformed: 0, legacyRows: 0 };
      let cursor = null;
      do {
        const batch = await verifier.runBatch({ cursor, limit });
        for (const key of Object.keys(counts)) counts[key] += batch[key];
        cursor = batch.cursor;
      } while (cursor !== null);
      tables.push({ table: name, notNull, ...counts });
    } catch {
      tables.push({ table: name, reason: "schema-or-read" });
    }
  }
  const passed = tables.every(row => !row.reason && !row.pending && !row.incomplete && !row.malformed && (!requireNotNull || row.notNull));
  if (!passed) process.exitCode = 1;
  if (json) console.log(JSON.stringify({ state: passed ? "ready" : "blocked", tables }, null, 2));
  else {
    console.log("Protected storage verification (read-only; not a decryption check)");
    if (requireNotNull) console.log("Both storage columns must be NOT NULL.");
    for (const row of tables) {
      console.log(row.reason ? row.table + ": could not check schema or read rows." :
        row.table + ": " + row.rows + " checked; " + row.pending + " pending; " + row.incomplete +
        " incomplete; " + row.malformed + " malformed; " + row.legacyRows + " grouped legacy rows (structure only); storage " +
        (row.notNull ? "NOT NULL." : "nullable."));
    }
  }
}
async function backfill(settings, { apply, table, json, limit }) {
  const tables = Object.keys(defineProtection(settings?.protection)).sort();
  if (table && !tables.includes(table)) {
    console.error("The requested table is not in the migration protection configuration.");
    process.exitCode = 1;
    return;
  }
  const checked = [];
  // Check the entire selected set before the first write. Only configured tables
  // are considered, never tables discovered by scanning the database.
  for (const name of table ? [table] : tables) {
    try {
      const migration = createPlaintextMigration({ ...settings, table: name });
      const plan = await migration.preview();
      checked.push({ migration, plan, reason: plan.incomplete ? "incomplete" :
        plan.invalidPlaintext ? "invalid-plaintext" : undefined });
    } catch (error) {
      const issue = error?.migrationIssue ?? { reason: "schema-or-read" };
      checked.push({ plan: { table: name, ...issue }, reason: issue.reason });
    }
  }
  const blocked = checked.some(entry => entry.reason);
  const plans = checked.map(entry => entry.plan);
  const pendingRows = plans => plans.reduce((sum, plan) => sum + (plan.pending ?? 0), 0);
  if (!apply) {
    if (json) {
      console.log(JSON.stringify(table ? plans[0] :
        { state: blocked ? "blocked" : "ready", pending: blocked ? null : pendingRows(plans), tables: plans }, null, 2));
    } else {
      console.log("Plaintext backfill preview (read-only): " + plans.length + " table(s).");
      for (const { plan, reason } of checked) {
        if (plan.reason) console.log(plan.table + ": check failed (" + plan.reason + ")" +
          (plan.fields ? ": " + plan.fields.join(", ") : "") + "." + storageHint(plan.reason));
        else console.log(plan.table + " (" + plan.fields.join(", ") + "): " + plan.pending + " pending; " +
          plan.incomplete + " incomplete; " + plan.invalidPlaintext + " with unsupported legacy values.");
        for (const item of plan.mismatches ?? []) {
          console.log("  " + plan.table + "." + item.field + ": configured " + formatField(item.expected) +
            "; Drizzle " + formatField(item.actual) + ". Match the source definition.");
        }
        if (plan.invalidFields) console.log("  Invalid columns: " + plan.invalidFields.join(", "));
        for (const warning of plan.warnings ?? []) console.log("  " + warning.field + ": " + warning.type +
          " (" + warning.rows + " non-NULL row(s)); restores the same type.");
        if (reason) process.exitCode = 1;
      }
    }
    if (blocked) process.exitCode = 1;
    return;
  }
  if (blocked) {
    process.exitCode = 1;
    const problems = checked.filter(entry => entry.reason).map(({ plan, reason }) => ({ table: plan.table, reason,
      ...((plan.invalidFields ?? plan.fields) ? { fields: plan.invalidFields ?? plan.fields } : {}),
      ...(plan.mismatches ? { mismatches: plan.mismatches } : {}) }));
    console.log(json ? JSON.stringify({ state: "blocked", migrated: 0, problems }, null, 2) :
      "No rows were changed. Preflight failed: " + problems.map(p => p.table + " (" + p.reason + (p.fields ? ": " + p.fields.join(", ") : "") + ")" + storageHint(p.reason)).join(", "));
    return;
  }
  const results = [];
  for (const { migration, plan } of checked) {
    let migrated = 0, skipped = 0, state = "done", reason, pending = plan.pending;
    try {
      if (pending) {
        do {
          const batch = await migration.runBatch({ limit });
          migrated += batch.migrated;
          skipped += batch.skipped;
          ({ state, reason } = batch);
        } while (state === "more");
      }
      const remaining = await migration.preview();
      pending = remaining.pending;
      if (state !== "blocked" && (pending || remaining.incomplete)) {
        state = "blocked"; reason = "changed";
      }
    } catch { state = "blocked"; reason = "migration"; pending = null; }
    const result = { table: plan.table, state, migrated, skipped, pending, ...(reason ? { reason } : {}) };
    results.push(result);
    if (!json) console.log(plan.table + ": " + migrated + " migrated, " + skipped + " already migrated, " +
      (pending === null ? "pending count unknown." : pending + " pending.") + (reason ? " Stopped (" + reason + ")." : ""));
    if (state === "blocked") break;
  }
  const last = results.at(-1);
  if (json) console.log(JSON.stringify(table ? last : {
    state: last.state, migrated: results.reduce((sum, row) => sum + row.migrated, 0),
    tables: results, notStarted: plans.slice(results.length).map(plan => plan.table),
  }, null, 2));
  else console.log(last.state === "blocked" ?
    "Original plaintext was not removed. Rerun after resolving the issue." : "Original plaintext was not removed.");
  if (last.state === "blocked") process.exitCode = 1;
}
function formatField(spec) { return spec ? spec.type + (spec.nullable ? " nullable" : " NOT NULL") : "unsupported"; }
function storageHint(reason) {
  if (reason === "invalid-storage") return " Use protectedColumns() with nullable migration storage in Drizzle.";
  if (reason === "storage-schema-mismatch") return " Apply the matching migration for both nullable TEXT storage columns.";
  if (reason === "source-db-schema-mismatch") return " Apply the matching source schema before migrating.";
  if (reason === "source-definition-mismatch") return " Match the Drizzle source definition; run preview for details.";
  return "";
}
function printSettingsPlan(plan, json) {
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
