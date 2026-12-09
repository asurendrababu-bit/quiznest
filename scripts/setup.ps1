$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)
if (Test-Path -LiteralPath '.env') { Write-Output 'Existing .env retained.'; exit 0 }
function New-Secret { $bytes = New-Object byte[] 32; [System.Security.Cryptography.RandomNumberGenerator]::Fill($bytes); [Convert]::ToHexString($bytes).ToLowerInvariant() }
$text = Get-Content -Raw '.env.example'
foreach ($key in @('POSTGRES_PASSWORD','DB_PASSWORD','FLYWAY_PASSWORD','SESSION_SECRET','ADMIN_PASSWORD')) {
  $text = $text -replace "(?m)^$key=\r?$", "$key=$(New-Secret)"
}
[System.IO.File]::WriteAllText((Join-Path (Get-Location) '.env'), $text)
Write-Output 'Created .env with generated local credentials. ADMIN_PHONE and ADMIN_PASSWORD are in that file.'
exit 0
