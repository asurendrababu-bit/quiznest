param([switch]$Integration, [switch]$Browser)
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)
$priorPort = $env:APP_PORT
$priorOrigin = $env:APP_ORIGIN
$priorDbPort = $env:POSTGRES_HOST_PORT
try {
  $env:APP_PORT = '8091'
  # Avoid the HTTPS-preloaded .app TLD by using an explicit Docker network alias.
  $env:APP_ORIGIN = 'http://quiznest-app:3000'
  # A separate project does not isolate host ports. Let Docker allocate a free
  # loopback database port so QA can coexist with the normal local stack.
  $env:POSTGRES_HOST_PORT = '0'
  $compose = @('compose','--env-file','.env','-f','compose.quiznest.yaml','-p','quiznest-qa')
  docker @compose up -d --wait app
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  docker @compose --profile test run --rm --no-deps test npm test
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  if ($Integration) {
    docker @compose --profile test run --rm --no-deps test npm run test:integration
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  }
  if ($Browser) {
    docker @compose --profile e2e run --rm --no-deps e2e
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  }
} finally {
  $env:APP_PORT = $priorPort
  $env:APP_ORIGIN = $priorOrigin
  $env:POSTGRES_HOST_PORT = $priorDbPort
}
