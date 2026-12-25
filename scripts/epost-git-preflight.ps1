# Fail-closed identity check before any GitHub operation. Prints no credential values.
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
$remotes = @(git -C $root remote)
Add-EPostCheck $report 'no other remotes' ($remotes.Count -eq 1)
$helpers = @(git -C $root config --get-urlmatch credential.helper $identity.OriginUrl)
Add-EPostCheck $report 'credential helper is ePost-only' (($helpers -join '') -like '*epost-git-credential.ps1*')

$token = Get-EPostSecret 'github'
Add-EPostCheck $report 'credential available' ([bool]$token) (Get-EPostCredentialTarget 'github')
if ($token) {
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $headers = @{ Authorization = "Bearer $token"; Accept = 'application/vnd.github+json'; 'User-Agent' = 'epost-preflight' }
    try {
        $user = Invoke-RestMethod -Uri 'https://api.github.com/user' -Headers $headers
        Add-EPostCheck $report 'authenticated identity' ($user.login -eq $identity.GitHubOwner) $user.login
        $repo = Invoke-RestMethod -Uri ('https://api.github.com/repos/' + $identity.GitHubRepo) -Headers $headers
        Add-EPostCheck $report 'repository' ($repo.full_name -eq $identity.GitHubRepo -and $repo.owner.login -eq $identity.GitHubOwner) $repo.full_name
        if ($ForPush) {
            Add-EPostCheck $report 'repository visibility approved' ([bool]$repo.private -or $identity.PublicRepositoryApproved) "private=$($repo.private)"
            Add-EPostCheck $report 'push permission' ([bool]$repo.permissions.push)
        } else {
            Write-Host ("[INFO] private={0} push={1} (checked with -ForPush)" -f $repo.private, $repo.permissions.push)
        }
    } catch {
        Add-EPostCheck $report 'GitHub API' $false "request failed (HTTP $([int]$_.Exception.Response.StatusCode))"
    }
}
if (Test-EPostReport $report) { Write-Host 'GIT PREFLIGHT: PASS'; exit 0 }
Write-Host 'GIT PREFLIGHT: FAIL - do not push. There is no fallback account.'
exit 1
