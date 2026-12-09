#!/usr/bin/env bash
# Exercise release ordering without Azure credentials, network requests, or a database.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
temp=$(mktemp -d)
trap 'rm -rf "$temp"' EXIT
mkdir "$temp/bin"
export DEPLOY_TEST_LOG="$temp/calls"
export AZURE_RESOURCE_GROUP=test-group CONTAINER_APP_NAME=test-app MIGRATION_JOB_NAME=test-migrate
export APP_IMAGE=test/app:1 MIGRATION_IMAGE=test/migrate:1 RELEASE_VERSION=1.0.0-1001
export GITHUB_RUN_ID=123 GITHUB_RUN_ATTEMPT=1

cat > "$temp/bin/az" <<'MOCK'
#!/usr/bin/env bash
set -eu
case "$*" in
  'extension add '*) ;;
  *activeRevisionsMode*) echo Single ;;
  *triggerType*) echo Manual ;;
  'containerapp job update '*) echo migration-update >> "$DEPLOY_TEST_LOG" ;;
  'containerapp job start '*) echo migration-start >> "$DEPLOY_TEST_LOG"; echo migration-execution-1 ;;
  'containerapp job execution show '*)
    [[ "$*" == *'--job-execution-name migration-execution-1'* ]] || exit 2
    case "$DEPLOY_TEST_SCENARIO" in
      migration-fails) echo Failed ;;
      migration-times-out) echo Running ;;
      *) echo migration-success >> "$DEPLOY_TEST_LOG"; echo Succeeded ;;
    esac ;;
  'containerapp update '*) echo app-update >> "$DEPLOY_TEST_LOG" ;;
  'containerapp revision show '*) echo Healthy ;;
  *ingress.fqdn*) echo quiznest.example.test ;;
  *) echo "Unexpected Azure command: $*" >&2; exit 2 ;;
esac
MOCK
cat > "$temp/bin/curl" <<'MOCK'
#!/usr/bin/env bash
set -eu
case "${*: -1}" in
  */info|*/ui-info)
    if [[ "$DEPLOY_TEST_SCENARIO" == wrong-version ]]; then echo '{"version":"old"}'; else printf '{"version":"%s"}\n' "$RELEASE_VERSION"; fi ;;
  *) echo OK ;;
esac
MOCK
cat > "$temp/bin/jq" <<'MOCK'
#!/usr/bin/env node
process.stdin.setEncoding('utf8');let input='';process.stdin.on('data',x=>input+=x);process.stdin.on('end',()=>console.log(JSON.parse(input).version));
MOCK
printf '#!/usr/bin/env bash\nexit 0\n' > "$temp/bin/sleep"
chmod +x "$temp/bin/"*
export PATH="$temp/bin:$PATH"

for scenario in success migration-fails migration-times-out wrong-version; do
  export DEPLOY_TEST_SCENARIO="$scenario"
  : > "$DEPLOY_TEST_LOG"
  if bash "$root/scripts/deploy-azure.sh" > "$temp/output" 2>&1; then result=0; else result=$?; fi
  if [[ "$scenario" == success ]]; then
    [[ "$result" == 0 ]] || { cat "$temp/output"; exit 1; }
    expected=$'migration-update\nmigration-start\nmigration-success\napp-update'
    [[ "$(cat "$DEPLOY_TEST_LOG")" == "$expected" ]]
  else
    [[ "$result" != 0 ]] || { echo "Expected failure: $scenario"; exit 1; }
    if [[ "$scenario" == migration-* ]]; then
      if grep -q app-update "$DEPLOY_TEST_LOG"; then echo 'App deployed despite migration failure'; exit 1; fi
    fi
  fi
  echo "PASS: $scenario"
done
