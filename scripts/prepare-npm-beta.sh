#!/usr/bin/env bash
# Only prepares a tested package. npm publishing is handled by the separate Actions job.
set -euo pipefail

tag=${1:-}
out=${2:-}
if [[ ! "$tag" =~ ^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)-beta\.[1-9][0-9]*$ ]] || [[ "$out" != /* ]]; then
  echo "Usage: bash scripts/prepare-npm-beta.sh vX.Y.Z-beta.N /absolute/output/directory" >&2
  exit 2
fi
root=$(git rev-parse --show-toplevel)
main=$(git rev-parse --verify refs/remotes/origin/main^{commit})
commit=$(git rev-parse --verify "refs/tags/$tag^{commit}")
if ! git merge-base --is-ancestor "$commit" "$main"; then
  echo "The requested tag is not on origin/main" >&2
  exit 3
fi
temp=$(mktemp -d)
trap 'rm -rf -- "$temp"' EXIT
mkdir "$temp/source"
git archive "$commit" | tar -x -C "$temp/source"
cd "$temp/source"
EXPECTED_VERSION="${tag#v}" node --input-type=module <<'JS'
import { readFileSync } from "node:fs";
const pkg = JSON.parse(readFileSync("package.json", "utf8"));
if (pkg.name !== "@tsuifuda/drizzle" || pkg.private === true ||
    pkg.repository?.url !== "git+https://github.com/tsuifuda/drizzle.git" ||
    pkg.version !== process.env.EXPECTED_VERSION ||
    pkg.publishConfig?.tag !== "beta" || pkg.publishConfig?.access !== "public" ||
    pkg.publishConfig?.registry !== "https://registry.npmjs.org/") {
  throw new Error("Package name, beta version and npm publish configuration must match the tag");
}
console.log("Validated " + pkg.name + "@" + pkg.version);
JS
npm ci --ignore-scripts --no-audit --no-fund
npm test
npm run typecheck
npm ci --prefix lab --ignore-scripts --no-audit --no-fund
npm --prefix lab test
DRIZZLE_PACK_DESTINATION="$out" npm run check:package
tarball="$out/tsuifuda-drizzle-${tag#v}.tgz"
test -f "$tarball"
printf 'Tested artifact: %s\n' "$tarball"
