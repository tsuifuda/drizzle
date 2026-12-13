import { mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { generateMigrationDraft, migrationDraftDigest, runCutoverJob } from "../src/cutover.mjs";

export const finishUsage = `  tsuifuda-drizzle migration draft-cutover --config FILE
  tsuifuda-drizzle migration draft-cleanup --config FILE
  tsuifuda-drizzle migration cutover --apply --config FILE --draft FILE --reviewed-sha256 HASH --target DATABASE_ID`;

export async function finishCommand(command, args) {
  const flags = new Map();
  const apply = command === "cutover";
  const expected = new Set(apply ? ["--config", "--draft", "--reviewed-sha256", "--target", "--apply"] : ["--config"]);
  for (let index = 0; index < args.length; index++) {
    const flag = args[index];
    if (!expected.has(flag) || flags.has(flag) || (flag !== "--apply" && (!args[index + 1] || args[index + 1].startsWith("--")))) {
      console.error(finishUsage); process.exitCode = 2; return;
    }
    flags.set(flag, flag === "--apply" ? true : args[++index]);
  }
  if (flags.size !== expected.size) { console.error(finishUsage); process.exitCode = 2; return; }

  let settings;
  try {
    ({ default: settings } = await import(pathToFileURL(resolve(flags.get("--config"))).href));
    if (apply) {
      const draft = JSON.parse(await readFile(flags.get("--draft"), "utf8"));
      const result = await runCutoverJob(settings, { draft, reviewedSha256: flags.get("--reviewed-sha256"),
        expectedTarget: flags.get("--target") });
      console.log(JSON.stringify(result));
      if (result.state !== "done") process.exitCode = 1;
      return;
    }
    const kind = command === "draft-cutover" ? "cutover" : "cleanup";
    const draft = await generateMigrationDraft(settings, kind);
    const hash = await migrationDraftDigest(draft);
    const root = resolve(".tsuifuda-drafts");
    await mkdir(root, { recursive: true, mode: 0o700 });
    if (await realpath(root) !== join(await realpath(process.cwd()), ".tsuifuda-drafts")) {
      throw new Error("Review output directory must not be a symlink");
    }
    const out = join(root, kind + "-" + hash.slice(0, 12));
    await mkdir(out, { mode: 0o700 });
    await writeFile(join(out, "draft.json"), JSON.stringify(draft, null, 2) + "\n", { flag: "wx", mode: 0o600 });
    await writeFile(join(out, "migration.sql.review"), draft.statements.join("\n") + "\n", { flag: "wx", mode: 0o600 });
    console.log("Review draft: " + out);
    console.log("Review SHA-256: " + hash);
    console.log(kind === "cutover" ?
      "Review and rehearse this exact draft. Do not commit it to an auto-deploy migrations folder before backfill and verification." :
      "Destructive proposal. Keep out of automatic deployment until you have confirmed recovery and that no application still uses the old columns.");
  } catch (error) {
    // Only show errors produced by our generator. Never print SQL or raw driver exceptions.
    const message = error?.message ?? "";
    const safe = /^(Configured table not found|Invalid protected storage|Review dependent view\/trigger before generating|Unsupported table storage options|Review foreign-key dependencies before generating|Install drizzle-kit@|Unsupported Drizzle Kit snapshot version|Actual database schema differs|Expected both storage columns|Finish the NOT NULL cutover|Cleanup would remove|No schema changes|The generated migration failed|Review output directory)/.test(message);
    console.error(safe ? message : "Could not generate or run the draft. Check the configuration, output path and database access.");
    process.exitCode = 1;
  } finally {
    try { await settings?.close?.(); }
    catch { console.error("Could not close the migration database connection."); process.exitCode = 1; }
  }
}
