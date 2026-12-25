# Combined identity preflight. Exit code 0 only when both GitHub and Cloudflare checks pass.
param([switch]$ForPush, [ValidateSet('staging', 'production')][string]$Environment = 'staging')
$shell = (Get-Process -Id $PID).Path
$gitArgs = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', (Join-Path $PSScriptRoot 'epost-git-preflight.ps1'))
if ($ForPush) { $gitArgs += '-ForPush' }
& $shell @gitArgs
$git = $LASTEXITCODE
& $shell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'epost-cloudflare-preflight.ps1') -Environment $Environment
$cloudflare = $LASTEXITCODE
if ($git -eq 0 -and $cloudflare -eq 0) { Write-Host 'EPOST PREFLIGHT: PASS'; exit 0 }
Write-Host 'EPOST PREFLIGHT: FAIL'
exit 1
