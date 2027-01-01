# Deploys the ePost.pk website to the dedicated ePost Cloudflare account. Staging first; production only after a passing staging test.
# Uses ONLY the stored EPOST-CF-DEPLOY credential. Prints no credential values. Removes nothing.
param(
    [ValidateSet('staging', 'production')][string]$Environment = 'staging',
    [string]$StagingUrl = '',                 # required for production: the tested staging URL
    [switch]$AllowDnsOverride,                # production only: let Cloudflare replace the proxied A/AAAA/CNAME records of epost.pk and www.epost.pk
    [switch]$SkipTests
)
Import-Module (Join-Path $PSScriptRoot 'lib\EPost.Common.psm1') -Force
$identity = Get-EPostIdentity
$root = $identity.AppRoot
$shell = (Get-Process -Id $PID).Path
function Step($text) { Write-Host "[STEP] $text" }
function Fail($text) { Write-Host "[STOP] $text"; exit 1 }

if ($Environment -eq 'production') {
    # Merge first, deploy second (EPOST-MO-005): production is only ever the merged main branch, exactly as GitHub has it.
    Step 'merge-first gate: this checkout must be origin/main, with nothing uncommitted'
    & git -C $root fetch --quiet origin main; if ($LASTEXITCODE) { Fail 'origin/main could not be fetched; production not touched.' }
    $head = (& git -C $root rev-parse HEAD).Trim(); $merged = (& git -C $root rev-parse origin/main).Trim()
    if ($head -ne $merged) { Fail 'This checkout is not origin/main. Merge the pull request, check out the merged main, then deploy.' }
    if (& git -C $root status --porcelain) { Fail 'There are uncommitted or untracked files. Production is built only from the merged commit.' }
}

Step 'preflight (identity, account, zone, token)'
& $shell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'epost-cloudflare-preflight.ps1') -Environment $Environment -Purpose deploy
if ($LASTEXITCODE -ne 0) { Fail 'Cloudflare preflight failed.' }
if ($Environment -eq 'production' -and -not $StagingUrl) { Fail 'Production needs -StagingUrl of a staging deployment that passed the site tests.' }

Step 'isolation audit (live resource ownership and bindings, both ePost credentials; EPOST-006B)'
foreach ($purpose in 'read', 'deploy') {
    & $shell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'epost-isolation-audit.ps1') -Purpose $purpose
    if ($LASTEXITCODE -ne 0) { Fail "Isolation audit failed ($purpose credential); nothing was deployed. See docs/PROJECT_ISOLATION.md." }
}

Push-Location $root
try {
    if (-not $SkipTests) {
        Step 'typecheck, unit tests, build'
        & npm run typecheck; if ($LASTEXITCODE) { Fail 'typecheck failed' }
        & npm test; if ($LASTEXITCODE) { Fail 'unit tests failed' }
    }
    & npm run build; if ($LASTEXITCODE) { Fail 'build failed' }
    if (-not $SkipTests) { & node tests/site-smoke.mjs; if ($LASTEXITCODE) { Fail 'site tests failed on the local build' } }

    Step 'DNS and configuration backup (before any routing change)'
    & $shell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'epost-dns-backup.ps1') -Purpose deploy -Label "pre-$Environment"
    if ($LASTEXITCODE -ne 0) { Fail 'DNS backup failed; nothing was changed.' }

    if ($Environment -eq 'production') {
        Step "staging gate: site tests against $StagingUrl"
        Initialize-EPostNative
        $env:STAGING_KEY = [EPost.CredStore]::Read('ePost/worker-STAGING_KEY-staging')   # staging is private; the key never leaves this process
        $env:SITE_URL = $StagingUrl; & node tests/site-smoke.mjs; $code = $LASTEXITCODE; $env:SITE_URL = $null; $env:STAGING_KEY = $null
        if ($code) { Fail 'Staging tests failed; production not touched.' }
        if (-not $AllowDnsOverride) { Fail 'Production attaches epost.pk and www.epost.pk to the Worker, replacing their proxied A/AAAA/CNAME records (TXT/Firebase records are kept). Review the DNS backup, then re-run with -AllowDnsOverride.' }
    }

    $env:CLOUDFLARE_API_TOKEN = Get-EPostSecret 'cf-deploy'
    $env:CLOUDFLARE_ACCOUNT_ID = $identity.CfAccountId
    $env:XDG_CONFIG_HOME = Join-Path $identity.AuthRoot 'wrangler'
    $env:WRANGLER_SEND_METRICS = 'false'
    $wrangler = Join-Path $root 'node_modules\wrangler\bin\wrangler.js'
    Step "wrangler deploy ($Environment)"
    if ($Environment -eq 'production') { & node $wrangler deploy --env production } else { & node $wrangler deploy --env="" }
    if ($LASTEXITCODE -ne 0) { Fail 'wrangler deploy failed. Nothing was removed; see the DNS backup to compare.' }
} finally {
    Pop-Location
    $env:CLOUDFLARE_API_TOKEN = $null; $env:CLOUDFLARE_ACCOUNT_ID = $null; $env:XDG_CONFIG_HOME = $null; $env:SITE_URL = $null
}
Write-Host "DEPLOY ($Environment): done. Next: scripts\epost-test-live.ps1 -Environment $Environment"
