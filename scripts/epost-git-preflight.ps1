# Fail-closed identity and access check before any GitHub operation. Prints no credential values.
# Three separate levels are reported and never conflated:
#   1. IDENTITY           - who the ePost token authenticates as
#   2. ACCOUNT PERMISSION - what that account may do in the repository (informational; NOT proof the token may write)
#   3. TOKEN WRITE ACCESS - a git push --dry-run against the real remote, which makes GitHub authorise the push with THIS token
# The only proof of a completed push is: git ls-remote showing the pushed commit (see scripts/epost-git-verify-push.ps1).
param([switch]$ForPush)
Import-Module (Join-Path $PSScriptRoot 'lib\EPost.Common.psm1') -Force
$identity = Get-EPostIdentity
$report = New-EPostReport
$root = $identity.AppRoot

Add-EPostCheck $report 'workspace' ($root -eq $identity.ExpectedRoot) $root
$top = (git -C $root rev-parse --show-toplevel) -replace '/', '\'
Add-EPostCheck $report 'repository root' ($top -eq $root)
$fetch = git -C $root remote get-url origin 2>$null
$push = git -C $root remote get-url --push origin 2>$null
Add-EPostCheck $report 'origin URL' ($fetch -ceq $identity.OriginUrl -and $push -ceq $identity.OriginUrl) "$fetch"
Add-EPostCheck $report 'no other remotes' (@(git -C $root remote).Count -eq 1)
$helpers = @(git -C $root config --get-urlmatch credential.helper $identity.OriginUrl)
Add-EPostCheck $report 'credential helper is ePost-only' (($helpers -join '') -like '*epost-git-credential.ps1*')

$token = Get-EPostSecret 'github'
Add-EPostCheck $report 'credential available' ([bool]$token) (Get-EPostCredentialTarget 'github')
if ($token) {
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $headers = @{ Authorization = "Bearer $token"; Accept = 'application/vnd.github+json'; 'User-Agent' = 'epost-preflight' }
    try {
        $user = Invoke-RestMethod -Uri 'https://api.github.com/user' -Headers $headers
        Add-EPostCheck $report 'IDENTITY: token authenticates as owner' ($user.login -eq $identity.GitHubOwner) $user.login
        $repo = Invoke-RestMethod -Uri ('https://api.github.com/repos/' + $identity.GitHubRepo) -Headers $headers
        Add-EPostCheck $report 'repository found' ($repo.full_name -eq $identity.GitHubRepo -and $repo.owner.login -eq $identity.GitHubOwner) $repo.full_name
        Write-Host ("[INFO] ACCOUNT PERMISSION (not token proof): push={0} admin={1}" -f $repo.permissions.push, $repo.permissions.admin)
        Write-Host ("[INFO] visibility: private={0}" -f $repo.private)
        if ($ForPush) {
            Add-EPostCheck $report 'visibility allowed for push' ([bool]$repo.private -or $identity.PublicRepositoryApproved) "private=$($repo.private) publicApproved=$($identity.PublicRepositoryApproved)"
        }
    } catch {
        Add-EPostCheck $report 'GitHub API' $false "request failed (HTTP $([int]$_.Exception.Response.StatusCode))"
    }
    if ($ForPush) {
        $branch = (git -C $root rev-parse --abbrev-ref HEAD).Trim()
        Add-EPostCheck $report 'push branch is not main' ($branch -ne 'main') $branch
        # Dry run: the receive-pack handshake is authorised with the token; no data is written to the remote.
        $dry = git -C $root push --dry-run origin $branch 2>&1 | Out-String
        $ok = ($LASTEXITCODE -eq 0)
        $why = if ($ok) { '' } elseif ($dry -match '403') { 'HTTP 403: the token cannot write (needs Contents: Read and write on this repository)' } else { 'git push dry-run failed' }
        Add-EPostCheck $report 'TOKEN WRITE ACCESS (git push --dry-run)' $ok $why
    } else {
        Write-Host '[INFO] token write access is only tested with -ForPush'
    }
}
if (Test-EPostReport $report) { Write-Host 'GIT PREFLIGHT: PASS'; exit 0 }
Write-Host 'GIT PREFLIGHT: FAIL - do not push. There is no fallback account.'
exit 1
