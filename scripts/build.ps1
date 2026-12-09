param([string]$BuildNumber = '')
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)
docker compose --env-file .env -f compose.quiznest.yaml --profile tools run --rm tools "node scripts/version.mjs $BuildNumber"
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
docker compose --env-file .env -f compose.quiznest.yaml build app test
exit $LASTEXITCODE
