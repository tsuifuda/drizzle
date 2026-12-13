import { DatabaseSync } from "node:sqlite";
import { catalog, configHash, fingerprint, inspectDependencies, tablesFor } from "./cutover-runtime.mjs";
export { migrationDraftDigest, runCutoverJob } from "./cutover-runtime.mjs";

const ident = value => '"' + value.replaceAll('"', '""') + '"';
function shapeFromScratch(db) {
  return db.prepare("SELECT type AS kind, name, tbl_name AS owner, sql AS ddl FROM sqlite_schema").all();
}
function withoutForeignKeyPragmas(statements) {
  return statements.filter(statement => !/^\s*PRAGMA\s+foreign_keys\s*=\s*(ON|OFF)\s*;?\s*$/i.test(statement));
}
export async function generateMigrationDraft(settings, kind) {
  if (kind !== "cutover" && kind !== "cleanup") throw new TypeError("Unsupported draft kind");
  const tables = tablesFor(settings), actual = await catalog(settings.db);
  await inspectDependencies(settings.db, actual, tables);
  let kit;
  try { kit = await import("drizzle-kit/api"); }
  catch { throw new Error("Install drizzle-kit@0.31.11 to generate drafts"); }
  const before = await kit.generateSQLiteDrizzleJson(Object.fromEntries(tables.map(({ name, table }) => [name, table])));
  if (before.version !== "6") throw new Error("Unsupported Drizzle Kit snapshot version");
  const empty = await kit.generateSQLiteDrizzleJson({});
  const seed = withoutForeignKeyPragmas(await kit.generateSQLiteMigration(empty, before));
  const scratch = new DatabaseSync(":memory:");
  try {
    for (const statement of seed) scratch.exec(statement);
    const actualFingerprint = await fingerprint(actual, tables);
    if (await fingerprint(shapeFromScratch(scratch), tables) !== actualFingerprint) {
      throw new Error("Actual database schema differs from Drizzle-generated schema; review manually");
    }
    let statements;
    if (kind === "cutover") {
      const after = structuredClone(before);
      after.prevId = before.id;
      after.id = crypto.randomUUID();
      for (const { name, storage } of tables) {
        for (const column of storage) {
          const found = after.tables[name]?.columns[column];
          if (!found || found.notNull) throw new Error("Expected both storage columns to be nullable: " + name);
          found.notNull = true;
        }
      }
      statements = withoutForeignKeyPragmas(await kit.generateSQLiteMigration(before, after));
    } else {
      statements = tables.flatMap(({ name, columns, fields }) => {
        if (!columns.protectedDetails.notNull || !columns.protectedRecordId.notNull) {
          throw new Error("Finish the NOT NULL cutover before drafting cleanup: " + name);
        }
        const old = fields.filter(field => Object.hasOwn(columns, field)).map(field => columns[field]);
        if (!old.length) return [];
        return old.map(column => {
          if (column === columns.protectedDetails || column === columns.protectedRecordId) {
            throw new Error("Cleanup would remove a protected storage column: " + name);
          }
          return "ALTER TABLE " + ident(name) + " DROP COLUMN " + ident(column.name) + ";";
        });
      });
    }
    if (!statements.length) throw new Error("No schema changes to generate");
    try { for (const statement of statements) scratch.exec(statement); }
    catch { throw new Error("The generated migration failed on an empty schema copy; review constraints and dependencies"); }
    return {
      version: 1, kind, protection: await configHash(tables), before: actualFingerprint,
      after: await fingerprint(shapeFromScratch(scratch), tables), statements,
    };
  } finally { scratch.close(); }
}
