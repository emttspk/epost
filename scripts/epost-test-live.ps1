# Runs the website acceptance tests (tests/site-smoke.mjs) against the deployed staging or production site. Read-only: it only fetches pages.
# Staging is private; its key is read from Windows Credential Manager and sent as a header (never printed).
param([ValidateSet('staging', 'production')][string]$Environment = 'staging')
Import-Module (Join-Path $PSScriptRoot 'lib\EPost.Common.psm1') -Force
$identity = Get-EPostIdentity
Initialize-EPostNative
if ($Environment -eq 'staging') { $env:SITE_URL = 'https://staging.epost.pk'; $env:STAGING_KEY = [EPost.CredStore]::Read('ePost/worker-STAGING_KEY-staging'); if (-not $env:STAGING_KEY) { Write-Host '[STOP] No staging key stored. Run epost-worker-secret.ps1 -Name STAGING_KEY -Generate first.'; exit 1 } }
else { $env:SITE_URL = 'https://epost.pk'; $env:STAGING_KEY = $null }
try { Push-Location $identity.AppRoot; & node tests/site-smoke.mjs; $code = $LASTEXITCODE } finally { Pop-Location; $env:SITE_URL = $null; $env:STAGING_KEY = $null }
exit $code
