# Configures THIS repository only (never --global): origin URL and the ePost-only credential helper.
Import-Module (Join-Path $PSScriptRoot 'lib\EPost.Common.psm1') -Force
$identity = Get-EPostIdentity
$root = $identity.AppRoot
if ($root -ne $identity.ExpectedRoot) { Write-Error "Refusing to configure: unexpected workspace $root"; exit 1 }
# No quotes or spaces in the helper: Windows PowerShell 5.1 mangles quoted native arguments, and the workspace path has no spaces.
$helper = '!powershell -NoProfile -ExecutionPolicy Bypass -File ' + ($root -replace '\\', '/') + '/scripts/epost-git-credential.ps1'
$existing = git -C $root remote
if ($existing -contains 'origin') { git -C $root remote set-url origin $identity.OriginUrl } else { git -C $root remote add origin $identity.OriginUrl }
# An empty value first clears helpers inherited from the system and global configuration, for this repository only.
foreach ($key in 'credential.helper', 'credential.https://github.com.helper') {
    git -C $root config --local --unset-all $key 2>$null
    git -C $root config --local --add $key '""'
    git -C $root config --local --add $key $helper
}
git -C $root config --local credential.useHttpPath true
Write-Host 'Repository-local git access configured.'
# Fail-closed push guard for every `git push` in this repository (tracked hook; see scripts/git-guard.mjs).
git -C $root config --local core.hooksPath .githooks
Write-Host 'Pre-push guard enabled (core.hooksPath=.githooks).'
