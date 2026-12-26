#!/usr/bin/env bash
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
temp=$(mktemp -d)
trap 'rm -rf "$temp"' EXIT
mkdir -p "$temp/bin" "$temp/scripts"
cp "$root"/scripts/{release.mjs,verify-ci-release.mjs,publish-ci-release.sh} "$temp/scripts/"
cp "$root"/{release.json,package.json} "$temp/"
export CI_RUN_ID=12345 DEPLOY_SHA=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa ACR_NAME=test
export GITHUB_ENV="$temp/environment" PUBLISH_LOG="$temp/calls"
cat > "$temp/bin/gh" <<'MOCK'
#!/usr/bin/env bash
set -eu
[[ "$PUBLISH_SCENARIO" != missing-artifact ]] || exit 1
dir="${*: -1}";mkdir -p "$dir"
if [[ "$*" == *quiznest-metadata* ]];then
 node -e 'const fs=require("fs");const value={version:"1.0.0-1016",buildNumber:1016,buildAt:"2026-12-26T18:00:00Z",sourceCommit:process.env.DEPLOY_SHA,ciRunId:"12345",ciRunNumber:58};if(process.env.PUBLISH_SCENARIO==="wrong-provenance")value.sourceCommit="b".repeat(40);fs.writeFileSync(process.argv[1]+"/release.json",JSON.stringify(value))' "$dir"
else touch "$dir/images.tar.gz";fi
MOCK
cat > "$temp/bin/docker" <<'MOCK'
#!/usr/bin/env bash
set -eu
case "$*" in
 'run '*scripts/verify-ci-release.mjs*) node scripts/verify-ci-release.mjs .local/ci-metadata/release.json "$DEPLOY_SHA" "$CI_RUN_ID" ;;
 'run '*--entrypoint*) node -e 'const fs=require("fs"),r=JSON.parse(fs.readFileSync(".local/ci-metadata/release.json"));r.component=process.argv[1].includes("/ui.json")?"quiznest-ui":"quiznest-api";if(process.env.PUBLISH_SCENARIO==="wrong-image")r.buildAt="2026-12-25T00:00:00Z";console.log(JSON.stringify(r))' "${*: -1}" ;;
 'image inspect '*) if [[ "$*" == *revision* ]];then echo "$DEPLOY_SHA";else echo 1.0.0-1016;fi ;;
 'load '*) echo load >> "$PUBLISH_LOG" ;;
 'tag '*) echo tag >> "$PUBLISH_LOG" ;;
 'push '*) echo push >> "$PUBLISH_LOG" ;;
 'pull '*) echo pull >> "$PUBLISH_LOG" ;;
 *) echo "Unexpected docker call: $*" >&2;exit 2 ;;
esac
MOCK
cat > "$temp/bin/az" <<'MOCK'
#!/usr/bin/env bash
set -eu
case "$*" in
 'acr show '*) echo test.azurecr.io ;;
 'acr login '*) ;;
 'acr repository show-tags '*)
  [[ "$PUBLISH_SCENARIO" != registry-fails ]] || exit 1
  if [[ "$PUBLISH_SCENARIO" == retry ]];then echo '["1.0.0-1016"]';else echo '[]';fi ;;
 *) echo "Unexpected Azure call: $*" >&2;exit 2 ;;
esac
MOCK
cat > "$temp/bin/jq" <<'MOCK'
#!/usr/bin/env node
import fs from 'node:fs';
const a=process.argv.slice(2),v=JSON.parse(fs.readFileSync(a.at(-1),'utf8'));
if(a.includes('--arg'))process.exit(v.includes(a[a.indexOf('--arg')+2])?0:1);
if(a.includes('-e'))process.exit(Array.isArray(v)&&v.every(x=>typeof x==='string')?0:1);
if(a.includes('del(.component)'))delete v.component;
console.log(JSON.stringify(Object.fromEntries(Object.entries(v).sort(([x],[y])=>x.localeCompare(y)))));
MOCK
chmod +x "$temp/bin/"*
export PATH="$temp/bin:$PATH"
cd "$temp"
for scenario in fresh retry wrong-provenance wrong-image missing-artifact registry-fails;do
 export PUBLISH_SCENARIO="$scenario"
 rm -rf .local
 : > "$PUBLISH_LOG";: > "$GITHUB_ENV"
 if bash scripts/publish-ci-release.sh > output 2>&1;then result=0;else result=$?;fi
 if [[ "$scenario" == fresh || "$scenario" == retry ]];then
  [[ "$result" == 0 ]] || { cat output;exit 1; }
  grep -q '^RELEASE_VERSION=1.0.0-1016$' "$GITHUB_ENV"
  if [[ "$scenario" == fresh ]];then [[ "$(grep -c '^push$' "$PUBLISH_LOG")" == 2 ]];else [[ "$(grep -c '^pull$' "$PUBLISH_LOG")" == 2 ]];! grep -q '^push$' "$PUBLISH_LOG";fi
 else
  [[ "$result" != 0 ]] || { echo "Expected failure: $scenario";exit 1; }
  ! grep -q '^push$' "$PUBLISH_LOG"
  [[ ! -s "$GITHUB_ENV" ]]
 fi
 echo "PASS: CI artifact promotion $scenario"
done
