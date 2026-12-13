import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { generateSQLiteDrizzleJson, generateSQLiteMigration } from "drizzle-kit/api";
import { sqliteTable, integer, text } from "drizzle-orm/sqlite-core";
import { protectedColumns } from "@tsuifuda/drizzle";
import { migrationDraftDigest } from "@tsuifuda/drizzle/migration";

test("reviewed cutover blocks wrong DB, drift, and incomplete data; cleanup remains a separate proposal", async () => {
  const dir = await mkdtemp(join(tmpdir(), "tsuifuda-cutover-"));
  try {
    const filename = join(dir, "local.sqlite"), config = join(dir, "config.mjs");
    const sqlite = new DatabaseSync(filename);
    const table = sqliteTable("inquiries", { id:integer().primaryKey(), email:text(), ...protectedColumns() });
    const empty = await generateSQLiteDrizzleJson({}), schema = await generateSQLiteDrizzleJson({ inquiries:table });
    for (const statement of await generateSQLiteMigration(empty, schema)) sqlite.exec(statement);
    sqlite.exec("INSERT INTO inquiries(id,email) VALUES (1,NULL);");
    const bindings = {
      drizzle: import.meta.resolve("drizzle-orm/sqlite-proxy"), core: import.meta.resolve("drizzle-orm/sqlite-core"),
      plugin: import.meta.resolve("@tsuifuda/drizzle"),
    };
    await writeFile(config, `
      import { DatabaseSync } from "node:sqlite";
      import { drizzle } from ${JSON.stringify(bindings.drizzle)};
      import { sqliteTable, integer, text } from ${JSON.stringify(bindings.core)};
      import { protectedColumns } from ${JSON.stringify(bindings.plugin)};
      const filename = ${JSON.stringify(filename)};
      const sqlite = new DatabaseSync(filename);
      const db = drizzle(async (sql, params, method) => {
        const statement = sqlite.prepare(sql);
        if (method === "run") { statement.run(...params); return { rows:[] }; }
        return { rows:statement.all(...params).map(row => Object.values(row)) };
      });
      const schema = { inquiries:sqliteTable("inquiries",{
        id:integer().primaryKey(),email:text(),...protectedColumns({nullable:!process.env.STRICT_SCHEMA})
      }) };
      export default { db, schema, close:()=>sqlite.close(),
        protection:{inquiries:{email:{type:"text",nullable:!process.env.CHANGE_PROTECTION}}},
        identifyTarget:()=>process.env.WRONG_TARGET ? "production-b" : "test-db",
        async applyCutover({statements,target}) {
          if (target !== "test-db") throw Error("unexpected target");
          if (process.env.APPLY_MODE === "not-applied") throw Error("simulated");
          sqlite.exec("BEGIN");
          try { for (const statement of statements) sqlite.exec(statement); sqlite.exec("COMMIT"); }
          catch (error) { sqlite.exec("ROLLBACK"); throw error; }
          if (process.env.APPLY_MODE === "response-lost") throw Error("simulated");
        }
      };
    `);
    const cli = fileURLToPath(new URL("../bin/tsuifuda-drizzle.mjs", import.meta.resolve("@tsuifuda/drizzle/migration")));
    const run = (command, args = [], env = {}) => spawnSync(process.execPath, [cli, "migration", command, "--config", config, ...args],
      { cwd:dir, encoding:"utf8", env:{ ...process.env, ...env } });
    const draft = run("draft-cutover");
    assert.equal(draft.status,0,draft.stderr);
    assert.match(draft.stdout,/Do not commit/);
    const out = /^Review draft: (.+)$/m.exec(draft.stdout)[1];
    const artifact = join(out,"draft.json");
    const contents = JSON.parse(await readFile(artifact,"utf8"));
    const hash = await migrationDraftDigest(contents);
    assert.match(out,/\.tsuifuda-drafts/);
    assert.match(await readFile(join(out,"migration.sql.review"),"utf8"),/NOT NULL/);
    assert.doesNotMatch(contents.statements.join("\n"),/PRAGMA/i);
    const applyArgs = ["--apply","--draft",artifact,"--reviewed-sha256",hash,"--target","test-db"];
    const cut = (env) => JSON.parse(run("cutover",applyArgs,env).stdout);
    assert.equal(cut({ WRONG_TARGET:"yes" }).reason,"target-mismatch");
    assert.equal(cut({ CHANGE_PROTECTION:"yes" }).reason,"draft-or-protection-mismatch");
    assert.equal(cut().reason,"verification-failed");
    assert.equal(sqlite.prepare("SELECT protected_details FROM inquiries").get().protected_details,null);
    sqlite.prepare("UPDATE inquiries SET protected_record_id=?, protected_details=?").run("fixture-1",
      '{"format":"tsuifuda-fields-v2","fields":{"email":null}}');
    sqlite.exec("CREATE INDEX drift ON inquiries(email)");
    assert.equal(cut().reason,"schema-mismatch-or-partial-apply");
    assert.equal(run("draft-cutover").status,1); // DB schema has an index absent from Drizzle.
    sqlite.exec("DROP INDEX drift; CREATE VIEW depending AS SELECT * FROM inquiries");
    assert.match(run("draft-cutover").stderr,/dependent view\/trigger/);
    sqlite.exec("DROP VIEW depending");
    assert.equal(cut({ APPLY_MODE:"not-applied" }).applied,"unknown");
    assert.equal(cut({ APPLY_MODE:"response-lost" }).applied,"unknown");
    const after = cut();
    assert.equal(after.applied,"already-applied");
    assert.equal(after.state,"done");
    assert.equal(sqlite.prepare("SELECT name FROM pragma_table_info('inquiries') WHERE name='email'").get().name,"email");
    assert.equal(run("verify",["--require-not-null"]).status,0);
    const cleanup = run("draft-cleanup",[],{ STRICT_SCHEMA:"yes" });
    assert.equal(cleanup.status,0,cleanup.stderr);
    const cleanupPath = /^Review draft: (.+)$/m.exec(cleanup.stdout)[1];
    const proposal = JSON.parse(await readFile(join(cleanupPath,"draft.json"),"utf8"));
    assert.deepEqual(proposal.statements,['ALTER TABLE "inquiries" DROP COLUMN "email";']);
    assert.equal(sqlite.prepare("SELECT email FROM inquiries").get().email,null); // Generation never removes it.
    sqlite.exec(proposal.statements.join("\n")); // Rehearse only in this disposable local fixture.
    assert.equal(sqlite.prepare("SELECT protected_record_id FROM inquiries").get().protected_record_id,"fixture-1");
    sqlite.close();
  } finally { await rm(dir,{recursive:true,force:true}); }
});
