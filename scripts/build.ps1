param([string]$ReleaseFile = '')
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)
# The CI runner must own these directories; the stamping container writes files
# inside them, and subsequent host-side artifact packaging creates subfolders.
New-Item -ItemType Directory -Force -Path .local,.build | Out-Null
$previousMetadata = $env:RELEASE_METADATA_FILE
$previousVersion = $env:RELEASE_VERSION
$previousCommit = $env:SOURCE_COMMIT
try {
  if ($ReleaseFile) {
    $resolved = (Resolve-Path -LiteralPath $ReleaseFile).Path
    $root = (Get-Location).Path + [IO.Path]::DirectorySeparatorChar
    if (-not $resolved.StartsWith($root, [StringComparison]::OrdinalIgnoreCase)) { throw 'ReleaseFile must be inside the repository so the container can read it.' }
    $env:RELEASE_METADATA_FILE = $resolved.Substring($root.Length).Replace('\','/')
  } elseif ($env:GITHUB_ACTIONS -ne 'true') {
    # Local builds reuse the published stamp. Offline work retains its last stamp.
    $baseline = Get-Content release.json -Raw | ConvertFrom-Json
    try {
      $published = Invoke-RestMethod -Uri $baseline.releaseInfoUrl -TimeoutSec 15
      $local = if (Test-Path .build/api.json) { Get-Content .build/api.json -Raw | ConvertFrom-Json } else { $baseline }
      if ($published.buildNumber -ge [Math]::Max($baseline.buildNumber,$local.buildNumber)) {
        New-Item -ItemType Directory -Force .local | Out-Null
        $published | ConvertTo-Json -Depth 10 | Set-Content .local/published-release.json
        $env:RELEASE_METADATA_FILE = '.local/published-release.json'
      }
    } catch { Write-Warning "Published metadata unavailable; reusing the saved release stamp. $($_.Exception.Message)" }
  }
  docker compose --env-file .env -f compose.quiznest.yaml --profile tools run --rm -e GITHUB_ACTIONS -e GITHUB_WORKFLOW -e GITHUB_RUN_NUMBER -e GITHUB_RUN_ID -e GITHUB_SHA -e CI_BUILD_AT -e RELEASE_METADATA_FILE tools 'node scripts/version.mjs'
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  $metadata = Get-Content .build/api.json -Raw | ConvertFrom-Json
  $env:RELEASE_VERSION = $metadata.version
  $env:SOURCE_COMMIT = if ($metadata.sourceCommit) { $metadata.sourceCommit } else { 'local-development' }
  docker compose --env-file .env -f compose.quiznest.yaml build app test
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  $releaseVersion = (Get-Content .build/api.json -Raw | ConvertFrom-Json).version
  docker image tag quiznest-app:local "quiznest-app:$releaseVersion"
  exit $LASTEXITCODE
} finally { $env:RELEASE_METADATA_FILE = $previousMetadata; $env:RELEASE_VERSION = $previousVersion; $env:SOURCE_COMMIT = $previousCommit }
