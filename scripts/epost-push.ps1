# The ONLY supported way to publish a branch: runs the full preflight, then the push guard, then pushes the current branch to origin.
# A failing preflight or guard stops here (exit 1) and nothing is pushed. Never pipe this script's output into another command that could hide its exit code.
# Example: powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\epost-push.ps1
param([string]$PreflightScript = (Join-Path $PSScriptRoot 'epost-preflight.ps1'), [switch]$SkipNetworkChecks)
$ErrorActionPreference = 'Stop'
$branch = (& git symbolic-ref --short -q HEAD)
if ($LASTEXITCODE -ne 0 -or -not $branch) { Write-Host '[FAIL] no branch checked out.'; exit 1 }
if ($branch -eq 'main' -or $branch -eq 'master') { Write-Host '[FAIL] push branch is main: switch to a feature branch and use a pull request.'; exit 1 }
& powershell -NoProfile -ExecutionPolicy Bypass -File $PreflightScript -ForPush
if ($LASTEXITCODE -ne 0) { Write-Host "[FAIL] preflight failed (exit $LASTEXITCODE). Nothing was pushed."; exit 1 }
& git push -u origin "HEAD:refs/heads/$branch"
if ($LASTEXITCODE -ne 0) { Write-Host "[FAIL] git push failed (exit $LASTEXITCODE)."; exit 1 }
Write-Host "[OK] pushed $branch."
exit 0
