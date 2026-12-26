# Makes `main` the default branch of emttspk/epost and protects it (no force-push, no deletion, no direct pushes needed to be blocked for the owner:
# the owner may still push through pull requests; status checks are not required because tests run locally).
# Needs the fine-grained token to have "Administration: Read and write" on this one repository. Never prints the token.
# -RequirePullRequests (EPOST-006): changes to main must come through a pull request (0 approvals needed because the owner is the only reviewer) and the rule also binds administrators,
# so nothing can be pushed straight to main, not even by mistake. Roll back by reverting through a pull request.
# Example: powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\epost-github-protect.ps1
param([switch]$CheckOnly, [switch]$RequirePullRequests)
Import-Module (Join-Path $PSScriptRoot 'lib\EPost.Common.psm1') -Force
$identity = Get-EPostIdentity
$token = Get-EPostSecret 'github'
$headers = @{ Authorization = "Bearer $token"; Accept = 'application/vnd.github+json'; 'X-GitHub-Api-Version' = '2022-11-28' }
$repo = 'https://api.github.com/repos/emttspk/epost'
function Get-Status($e) { try { [int]$e.Exception.Response.StatusCode } catch { 0 } }
$ok = $true
try { $info = Invoke-RestMethod -Headers $headers -Uri $repo; Write-Host "[INFO] default branch now: $($info.default_branch)" } catch { Write-Host "[STOP] cannot read repo ($(Get-Status $_))."; exit 1 }
if ($CheckOnly) {
    try { Invoke-RestMethod -Headers $headers -Uri "$repo/branches/main/protection" | Out-Null; Write-Host '[INFO] main is protected.' } catch { Write-Host "[INFO] main protection not readable/absent ($(Get-Status $_))." }
    exit 0
}
if ($info.default_branch -ne 'main') {
    try { Invoke-RestMethod -Method Patch -Headers $headers -Uri $repo -Body (@{ default_branch = 'main' } | ConvertTo-Json) -ContentType 'application/json' | Out-Null; Write-Host '[OK] default branch set to main.' }
    catch { Write-Host "[BLOCKED] default branch not changed (HTTP $(Get-Status $_)); the token needs Administration: Read and write."; $ok = $false }
} else { Write-Host '[OK] default branch already main.' }
$body = @{
    required_status_checks = $null
    enforce_admins = [bool]$RequirePullRequests
    required_pull_request_reviews = $(if ($RequirePullRequests) { @{ required_approving_review_count = 0; dismiss_stale_reviews = $false; require_code_owner_reviews = $false } } else { $null })
    restrictions = $null
    allow_force_pushes = $false
    allow_deletions = $false
    required_linear_history = $false
} | ConvertTo-Json -Depth 5
try { Invoke-RestMethod -Method Put -Headers $headers -Uri "$repo/branches/main/protection" -Body $body -ContentType 'application/json' | Out-Null; Write-Host $(if ($RequirePullRequests) { '[OK] main protected: pull requests required (also for administrators), force-push and deletion blocked.' } else { '[OK] main protected: force-push and deletion blocked.' }) }
catch { Write-Host "[BLOCKED] branch protection not applied (HTTP $(Get-Status $_)); needs Administration permission."; $ok = $false }
if (-not $ok) { exit 2 }
