#!/usr/bin/env bash
# Promote tested artifacts; never allocate a version or rebuild in deployment.
set -euo pipefail
for key in CI_RUN_ID DEPLOY_SHA ACR_NAME GITHUB_ENV; do
  [[ -n "${!key:-}" ]] || { echo "Missing release input: $key"; exit 1; }
done
mkdir -p .local/ci-metadata .local/ci-images
gh run download "$CI_RUN_ID" --name quiznest-metadata --dir .local/ci-metadata
gh run download "$CI_RUN_ID" --name quiznest-images --dir .local/ci-images
version=$(docker run --rm -v "$PWD:/app" -w /app node:22-bookworm-slim node scripts/verify-ci-release.mjs .local/ci-metadata/release.json "$DEPLOY_SHA" "$CI_RUN_ID")
docker load -i .local/ci-images/images.tar.gz

verify_app() {
  local image=$1
  for component in api ui; do
    docker run --rm --entrypoint cat "$image" "/app/metadata/$component.json" > ".local/$component-release.json"
    diff <(jq -S . .local/ci-metadata/release.json) <(jq -S 'del(.component)' ".local/$component-release.json")
  done
}
verify_migration() {
  [[ "$(docker image inspect "$1" --format '{{index .Config.Labels "org.opencontainers.image.revision"}}')" == "$DEPLOY_SHA" ]]
  [[ "$(docker image inspect "$1" --format '{{index .Config.Labels "org.opencontainers.image.version"}}')" == "$version" ]]
}
verify_app "quiznest-app:$version"
verify_migration "quiznest-migrate:$version"
registry=$(az acr show --name "$ACR_NAME" --query loginServer -o tsv)
az acr login --name "$ACR_NAME"
for repository in quiznest-app quiznest-migrate; do
  image="$registry/$repository:$version"
  az acr repository show-tags --name "$ACR_NAME" --repository "$repository" --output json > ".local/$repository-published-tags.json"
  jq -e 'type == "array" and all(.[]; type == "string")' ".local/$repository-published-tags.json" >/dev/null
  if jq -e --arg version "$version" 'index($version) != null' ".local/$repository-published-tags.json" >/dev/null; then
    # A retry reuses a verified published image instead of overwriting its tag.
    docker pull "$image"
    if [[ "$repository" == quiznest-app ]]; then verify_app "$image"; else verify_migration "$image"; fi
  else
    docker tag "$repository:$version" "$image"
    docker push "$image"
  fi
done
{
  echo "RELEASE_VERSION=$version"
  echo "APP_IMAGE=$registry/quiznest-app:$version"
  echo "MIGRATION_IMAGE=$registry/quiznest-migrate:$version"
} >> "$GITHUB_ENV"
