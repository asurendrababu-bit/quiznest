#!/usr/bin/env bash
set -euo pipefail

for key in AZURE_RESOURCE_GROUP CONTAINER_APP_NAME MIGRATION_JOB_NAME APP_IMAGE MIGRATION_IMAGE RELEASE_VERSION GITHUB_RUN_ID GITHUB_RUN_ATTEMPT; do
  [[ -n "${!key:-}" ]] || { echo "Missing deployment setting: $key"; exit 1; }
done
az extension add --name containerapp --upgrade --only-show-errors

# Resources, networking, identities and runtime secrets are provisioned once, not on each release.
mode=$(az containerapp show -g "$AZURE_RESOURCE_GROUP" -n "$CONTAINER_APP_NAME" --query properties.configuration.activeRevisionsMode -o tsv)
[[ "$mode" == Single ]] || { echo 'This workflow requires Single revision mode.'; exit 1; }
trigger=$(az containerapp job show -g "$AZURE_RESOURCE_GROUP" -n "$MIGRATION_JOB_NAME" --query properties.configuration.triggerType -o tsv)
[[ "$trigger" == Manual ]] || { echo 'The Flyway job must use a Manual trigger.'; exit 1; }

# Preserve all existing environment variables and secret references.
az containerapp job update -g "$AZURE_RESOURCE_GROUP" -n "$MIGRATION_JOB_NAME" \
  --image "$MIGRATION_IMAGE" --parallelism 1 --replica-completion-count 1 \
  --replica-retry-limit 0 --replica-timeout 600 --output none
execution=$(az containerapp job start -g "$AZURE_RESOURCE_GROUP" -n "$MIGRATION_JOB_NAME" --query name -o tsv)
[[ -n "$execution" ]] || { echo 'Azure did not return a migration execution name.'; exit 1; }
echo "Flyway execution: $execution"

migrated=false
for ((i=0;i<90;i++)); do
  status=$(az containerapp job execution show -g "$AZURE_RESOURCE_GROUP" -n "$MIGRATION_JOB_NAME" \
    --job-execution-name "$execution" --query properties.status -o tsv)
  case "$status" in
    Succeeded) migrated=true; break ;;
    Failed|Stopped|Degraded|Canceled|Cancelled) echo "Migration did not succeed: $status"; exit 1 ;;
  esac
  sleep 10
done
[[ "$migrated" == true ]] || { echo 'Timed out waiting for Flyway. App deployment has been stopped; inspect the job execution before retrying.'; exit 1; }

suffix="r${GITHUB_RUN_ID}a${GITHUB_RUN_ATTEMPT}"
revision="$CONTAINER_APP_NAME--$suffix"
az containerapp update -g "$AZURE_RESOURCE_GROUP" -n "$CONTAINER_APP_NAME" \
  --image "$APP_IMAGE" --revision-suffix "$suffix" --output none
echo "Application revision: $revision"

healthy=false
for ((i=0;i<60;i++)); do
  health=$(az containerapp revision show -g "$AZURE_RESOURCE_GROUP" -n "$CONTAINER_APP_NAME" \
    --revision "$revision" --query properties.healthState -o tsv)
  if [[ "$health" == Healthy ]]; then healthy=true; break; fi
  sleep 10
done
[[ "$healthy" == true ]] || { echo 'The new revision is not healthy. Inspect Azure revision logs; no database rollback was attempted.'; exit 1; }

fqdn=$(az containerapp show -g "$AZURE_RESOURCE_GROUP" -n "$CONTAINER_APP_NAME" --query properties.configuration.ingress.fqdn -o tsv)
[[ -n "$fqdn" ]] || { echo 'The app requires HTTPS ingress.'; exit 1; }
curl --fail --silent --show-error --retry 6 --retry-delay 10 --retry-all-errors --max-time 30 "https://$fqdn/health" >/dev/null
info=$(curl --fail --silent --show-error --retry 6 --retry-delay 10 --retry-all-errors --max-time 30 "https://$fqdn/info")
[[ "$(jq -r .version <<< "$info")" == "$RELEASE_VERSION" ]] || { echo 'The public API is not serving the expected release.'; exit 1; }
ui=$(curl --fail --silent --show-error --max-time 30 "https://$fqdn/ui-info")
[[ "$(jq -r .version <<< "$ui")" == "$RELEASE_VERSION" ]] || { echo 'The UI metadata does not match the release.'; exit 1; }
curl --fail --silent --show-error --max-time 30 "https://$fqdn/" >/dev/null
echo "Deployed $RELEASE_VERSION at https://$fqdn"
