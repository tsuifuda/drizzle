import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFile, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const project = fileURLToPath(new URL("../", import.meta.url));
const temp = await mkdtemp(join(tmpdir(), "tsuifuda-drizzle-"));
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
try {
  const [packed] = JSON.parse(execFileSync(npm, ["pack", "--json", "--ignore-scripts", "--pack-destination", temp],
    { cwd: project, encoding: "utf8" }));
  assert.deepEqual(packed.files.map(file => file.path).sort(),
    ["LICENSE", "README.md", "README.ja.md", "package.json", ...["browser", "fields", "index"].flatMap(name =>
      ["d.mts", "mjs"].map(ext => "src/" + name + "." + ext))].sort());
  await writeFile(join(temp, "package.json"), '{"name":"tsuifuda-drizzle-consumer","private":true,"type":"module"}\n');
  execFileSync(npm, ["install", "--ignore-scripts", "--no-audit", "--no-fund", "./" + packed.filename,
    "@tsuifuda/sdk@0.2.0-beta.1", "drizzle-orm@0.45.4"], { cwd: temp, stdio: "inherit" });
  await copyFile(join(project, "test", "consumer.test.mjs"), join(temp, "consumer.test.mjs"));
  execFileSync(process.execPath, ["--test", "consumer.test.mjs"], { cwd: temp, stdio: "inherit" });
} finally {
  await rm(temp, { recursive: true, force: true });
}
