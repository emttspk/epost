# GitHub CLI in an ePost-only context: separate config folder, ePost token injected for this call only.
# Never reads or changes the machine-wide gh login. Example: .\scripts\epost-gh.ps1 repo view emttspk/epost
Import-Module (Join-Path $PSScriptRoot 'lib\EPost.Common.psm1') -Force
$identity = Get-EPostIdentity
$token = Get-EPostSecret 'github'
if (-not $token) { Write-Error 'No ePost GitHub token stored. There is no fallback to another account.'; exit 1 }
if ($args.Count -ge 1 -and $args[0] -eq 'auth') { Write-Error "'gh auth' is not allowed here: it can overwrite another project's login."; exit 1 }
$env:GH_CONFIG_DIR = Join-Path $identity.AuthRoot 'gh'
$env:GH_TOKEN = $token
$env:GITHUB_TOKEN = $null
try { & gh @args; $code = $LASTEXITCODE } finally { $env:GH_TOKEN = $null; $env:GH_CONFIG_DIR = $null }
exit $code
