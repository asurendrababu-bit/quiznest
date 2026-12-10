param([string]$BuildNumber = '')
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)
docker compose --env-file .env -f compose.quiznest.yaml --profile tools run --rm tools "node scripts/version.mjs $BuildNumber"
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
docker compose --env-file .env -f compose.quiznest.yaml build app test
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
$releaseVersion = (Get-Content .build/api.json -Raw | ConvertFrom-Json).version
docker image tag quiznest-app:local "quiznest-app:$releaseVersion"
exit $LASTEXITCODE
