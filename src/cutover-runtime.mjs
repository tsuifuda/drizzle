import { getTableColumns, getTableName, is, sql } from "drizzle-orm";
import { SQLiteTable } from "drizzle-orm/sqlite-core";
import { defineProtection } from "./fields.mjs";
import { createMigrationVerifier } from "./migration.mjs";
import { compatibleProtectedStorage } from "./sqlite-schema.mjs";

export async function migrationDraftDigest(value) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(value)));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
}
const validTarget = value => typeof value === "string" && /^[A-Za-z0-9_.:-]{1,128}$/.test(value);
// Preserve literal values. Compare identifiers case-insensitively without requiring
// that SQLite and Drizzle spell quoting or whitespace identically.
function tokens(ddl) {
  return ddl.match(/'(?:''|[^'])*'|"(?:""|[^"])*"|`(?:``|[^`])*`|\[[^\]]*\]|[\p{L}\p{N}_$]+|[^\s]/gu) ?? [];
}
function normalized(ddl) {
  return tokens(ddl).map(token => token[0] === "'" ? token : token.replace(/^["`\[]|["`\]]$/g, "").toLowerCase());
}
function usesName(ddl, names) {
  // Treat both quoting styles as possible identifiers: false positives are safer here.
  return tokens(ddl).some(token => names.has(token.replace(/^['"`\[]|['"`\]]$/g, "").toLowerCase()));
}
export function tablesFor({ schema, protection }) {
  const config = defineProtection(protection);
  const tables = [...new Set(Object.values(schema ?? {}))].filter(value => is(value, SQLiteTable));
  return Object.keys(config).sort().map(name => {
    const matches = tables.filter(table => getTableName(table) === name);
    if (matches.length !== 1) throw new Error("Configured table not found: " + name);
    const [table] = matches, columns = getTableColumns(table);
    if (!compatibleProtectedStorage(columns)) throw new Error("Invalid protected storage: " + name);
    return { name, table, columns, fields: Object.keys(config[name]).sort(), definitions: config[name],
      storage: [columns.protectedRecordId.name, columns.protectedDetails.name] };
  });
}
export const configHash = tables => migrationDraftDigest(tables.map(({ name, storage, fields, definitions }) => [name, storage, fields.map(field => [field, definitions[field]])]));
export async function catalog(db) {
  return db.select({ kind:sql`type`, name:sql`name`, owner:sql`tbl_name`, ddl:sql`sql` })
    .from(sql`sqlite_schema`);
}
export function fingerprint(rows, tables) {
  const names = new Set(tables.map(({ name }) => name));
  return migrationDraftDigest(rows.filter(row => names.has(row.owner)).map(row => [
    row.kind, row.name, row.owner, row.ddl === null ? null : normalized(row.ddl),
  ]).map(row => JSON.stringify(row)).sort());
}
export async function inspectDependencies(db, rows, tables) {
  const names = new Set(tables.map(({ name }) => name.toLowerCase()));
  for (const row of rows) {
    if (["view", "trigger"].includes(row.kind) && (names.has(row.owner.toLowerCase()) || usesName(row.ddl ?? "", names))) {
      throw new Error("Review dependent view/trigger before generating: " + row.name);
    }
    if (row.kind === "table" && names.has(row.name.toLowerCase()) &&
        (usesName(row.ddl ?? "", new Set(["virtual", "strict"])) || /\bWITHOUT\s+ROWID\b/i.test(row.ddl ?? ""))) {
      throw new Error("Unsupported table storage options: " + row.name);
    }
  }
  const foreignKeys = await db.select({ owner:sql`s.name`, target:sql`f."table"` })
    .from(sql`sqlite_schema AS s JOIN pragma_foreign_key_list(s.name) AS f`)
    .where(sql`s.type = 'table'`);
  if (foreignKeys.some(row => names.has(row.owner.toLowerCase()) || names.has(row.target.toLowerCase()))) {
    throw new Error("Review foreign-key dependencies before generating");
  }
}
async function verifyAll(settings, tables) {
  for (const { name } of tables) {
    const verify = createMigrationVerifier({ ...settings, table: name });
    await verify.inspect();
    let cursor = null;
    do {
      const batch = await verify.runBatch({ cursor });
      if (batch.pending || batch.incomplete || batch.malformed) return false;
      cursor = batch.cursor;
    } while (cursor !== null);
  }
  return true;
}

export async function runCutoverJob(settings, { draft, reviewedSha256, expectedTarget } = {}) {
  let stage = "target-check", applied = "not-started";
  // The identifier must come from the adapter holding the actual connection, not from the draft or flags.
  const result = (state, reason) => ({ state, stage, applied, target: validTarget(expectedTarget) ? expectedTarget : null,
    ...(reason ? { reason } : {}) });
  try {
    if (!validTarget(expectedTarget) || typeof settings?.identifyTarget !== "function" ||
        await settings.identifyTarget() !== expectedTarget) return result("blocked", "target-mismatch");
    stage = "draft-check";
    const tables = tablesFor(settings);
    if (draft?.version !== 1 || draft.kind !== "cutover" || !Array.isArray(draft.statements) ||
        !draft.statements.length || draft.statements.some(statement => typeof statement !== "string" || !statement.trim()) ||
        !/^[a-f0-9]{64}$/.test(reviewedSha256 ?? "") ||
        await migrationDraftDigest(draft) !== reviewedSha256 || await configHash(tables) !== draft.protection) {
      return result("blocked", "draft-or-protection-mismatch");
    }
    stage = "preflight";
    const actual = await catalog(settings.db);
    const physical = await fingerprint(actual, tables);
    if (physical === draft.after) {
      stage = "postcheck";
      applied = "already-applied";
      return await verifyAll(settings, tables) ? result("done") : result("blocked", "verification-failed");
    }
    if (physical !== draft.before) return result("blocked", "schema-mismatch-or-partial-apply");
    if (typeof settings.applyCutover !== "function") return result("blocked", "missing-apply-adapter");
    await inspectDependencies(settings.db, actual, tables);
    if (!await verifyAll(settings, tables)) return result("blocked", "verification-failed");
    const current = await catalog(settings.db);
    await inspectDependencies(settings.db, current, tables);
    if (await settings.identifyTarget() !== expectedTarget || await configHash(tablesFor(settings)) !== draft.protection ||
        await fingerprint(current, tables) !== draft.before) return result("blocked", "changed-after-preflight");
    stage = "apply";
    applied = "unknown"; // A transport failure cannot establish whether D1 committed.
    await settings.applyCutover({ statements: [...draft.statements], target: expectedTarget, reviewedSha256 });
    applied = "reported-applied";
    stage = "postcheck";
    if (await settings.identifyTarget() !== expectedTarget || await fingerprint(await catalog(settings.db), tables) !== draft.after ||
        !await verifyAll(settings, tables)) return result("blocked", "verification-failed");
    applied = "confirmed";
    return result("done");
  } catch {
    return result("blocked", stage === "apply" ? "inspect-database-before-retry" : "check-failed");
  }
}
