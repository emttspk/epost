# After a push: proves the remote branch really holds the local commit. Read-only.
param([Parameter(Mandatory = $true)][string]$Branch)
Import-Module (Join-Path $PSScriptRoot 'lib\EPost.Common.psm1') -Force
$identity = Get-EPostIdentity
$local = (git -C $identity.AppRoot rev-parse $Branch).Trim()
$line = git -C $identity.AppRoot ls-remote origin "refs/heads/$Branch"
$remote = if ($line) { ($line -split '\s+')[0] } else { '' }
Write-Host "local  $local"
Write-Host "remote $remote"
if ($remote -and $remote -eq $local) { Write-Host 'PUSH VERIFIED: remote branch equals local commit'; exit 0 }
Write-Host 'PUSH NOT VERIFIED'; exit 1
