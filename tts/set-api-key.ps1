# Saves XAI_API_KEY to the project .env file (git-ignored; never deploy it)
$ErrorActionPreference = "Stop"
# This script lives in tts/, so the project root is its parent
$root = Split-Path $PSScriptRoot -Parent
$envFile = Join-Path $root ".env"

Write-Host ""
Write-Host "  Night Drift — save Grok / xAI API key" -ForegroundColor DarkYellow
Write-Host "  Key file: $envFile" -ForegroundColor Gray
Write-Host ""
Write-Host "  Get a key at: https://console.x.ai  (API Keys)" -ForegroundColor Gray
Write-Host "  Paste the key below. It will not be shown on the website." -ForegroundColor Gray
Write-Host ""

$secure = Read-Host "Paste XAI API key" -AsSecureString
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try {
  $key = [Runtime.InteropServices.Marshal]::PtrToStringAuto($bstr)
} finally {
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
}

$key = ($key -replace '[\r\n]', '').Trim()
if (-not $key) {
  Write-Host "No key entered. Nothing saved." -ForegroundColor Red
  exit 1
}
if ($key -notmatch '^xai-') {
  Write-Host "Warning: keys often start with 'xai-'. Saving anyway." -ForegroundColor Yellow
}

# Preserve other lines in .env if present
$lines = @()
if (Test-Path $envFile) {
  $lines = Get-Content $envFile | Where-Object { $_ -notmatch '^\s*XAI_API_KEY\s*=' }
}
$lines += "XAI_API_KEY=$key"
Set-Content -Path $envFile -Value ($lines -join "`n") -Encoding UTF8

Write-Host ""
Write-Host "  Saved." -ForegroundColor Green
Write-Host "  Next: double-click  tts\generate-sample.bat" -ForegroundColor Gray
Write-Host ""
pause
