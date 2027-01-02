# Runs the account API suite (tests/account-api.mjs) and the tracking/complaints/admin suite (tests/tracking-api.mjs) against the PRIVATE staging Worker on the real Cloudflare runtime.
# The Worker is switched to test mode (MAIL_MODE=outbox, fictional admin address) for the run only and is ALWAYS redeployed in normal mode afterwards.
# Uses the deploy credential and the stored staging key. Prints no secrets. Fictional data only.
# -Suites all (default) | commerce (EPOST-MO-005 plans, limits and administration) | payments (EPOST-007 payment reconciliation only) | mapping (EPOST-007A/B signed-in column matching journeys) | experience (EPOST-006D customer journeys only: the smallest run) | batch (EPOST-006C shared batch only) | workspace (EPOST-006A workspace UI only, e.g. when the account suite's per-address limits are still cooling down).
param([ValidateSet('all', 'workspace', 'batch', 'experience', 'payments', 'mapping', 'commerce')][string]$Suites = 'all')
Import-Module (Join-Path $PSScriptRoot 'lib\EPost.Common.psm1') -Force
$identity = Get-EPostIdentity
$root = $identity.AppRoot
$shell = (Get-Process -Id $PID).Path
& $shell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'epost-cloudflare-preflight.ps1') -Environment staging -Purpose deploy
if ($LASTEXITCODE -ne 0) { Write-Host '[STOP] preflight failed'; exit 1 }
foreach ($purpose in 'read', 'deploy') { & $shell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'epost-isolation-audit.ps1') -Purpose $purpose; if ($LASTEXITCODE -ne 0) { Write-Host '[STOP] isolation audit failed (EPOST-006B); nothing was deployed'; exit 1 } }
# Staging shares the daily row-write limit of the account with production: never let a test run take the live site down.
$written = Get-EPostRowsWrittenToday
Write-Host "[CHECK] rows written in the account today: $written of 100,000 (a run starts only below 50,000)"
if ($written -lt 0 -or $written -gt 50000) { Write-Host '[STOP] too little of the daily limit is left (or it cannot be read). Nothing was deployed. Run again after 00:00 UTC.'; exit 1 }
# EPOST-LAUNCH-001A: every other shared limit too.
& $shell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'epost-quota.ps1')
if ($LASTEXITCODE -ne 0) { Write-Host '[STOP] a daily limit is half used or cannot be read. Nothing was deployed. Run again after 00:00 UTC.'; exit 1 }
Initialize-EPostNative
$key = [EPost.CredStore]::Read('ePost/worker-STAGING_KEY-staging')
if (-not $key) { Write-Host '[STOP] no staging key stored'; exit 1 }
$env:CLOUDFLARE_API_TOKEN = Get-EPostSecret 'cf-deploy'
$env:CLOUDFLARE_ACCOUNT_ID = $identity.CfAccountId
$env:XDG_CONFIG_HOME = Join-Path $identity.AuthRoot 'wrangler'
$env:WRANGLER_SEND_METRICS = 'false'; $env:WRANGLER_HIDE_BANNER = 'true'
$wrangler = Join-Path $root 'node_modules\wrangler\bin\wrangler.js'
$code = 1
try {
    Push-Location $root
    Write-Host '[STEP] staging -> test mode'
    & node $wrangler deploy --env="" --var MAIL_MODE:outbox --var ADMIN_EMAILS:admin@example.com | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'deploy (test mode) failed' }
    # Edge propagation can take a while: start only after test mode has answered three times in a row (up to about 2 minutes).
    Start-Sleep -Seconds 20; $ready = 0
    for ($i = 0; $i -lt 24 -and $ready -lt 3; $i++) {
        try { $null = Invoke-WebRequest -UseBasicParsing -Uri 'https://staging.epost.pk/api/_test/outbox?to=x@example.com' -Headers @{ 'x-epost-staging-key' = $key }; $ready++ } catch { $ready = 0 }
        Start-Sleep -Seconds 4
    }
    if ($ready -lt 3) { throw 'staging did not switch to test mode in time' }
    $env:TARGET_URL = 'https://staging.epost.pk'; $env:STAGING_KEY = $key
    $code = 0
    if ($Suites -eq 'all') { & node tests/account-api.mjs; $code = $LASTEXITCODE }
    if ($code -eq 0 -and $Suites -eq 'all') { & node tests/tracking-api.mjs; $code = $LASTEXITCODE }
    if ($code -eq 0 -and $Suites -in 'all', 'workspace') { & node tests/workspace-ui.mjs; $code = $LASTEXITCODE }   # EPOST-006A unified workspace (desktop + mobile, screenshots)
    if ($code -eq 0 -and $Suites -notin 'experience', 'payments', 'mapping', 'commerce') { & node tests/batches-api.mjs; $code = $LASTEXITCODE }    # EPOST-006C shared batch API
    if ($code -eq 0 -and $Suites -notin 'experience', 'payments', 'mapping', 'commerce') { & node tests/workspace-flow.mjs; $code = $LASTEXITCODE } # EPOST-006C one upload, four services
    if ($code -eq 0 -and $Suites -in 'all', 'experience') { & node tests/experience-ui.mjs; $code = $LASTEXITCODE } # EPOST-006D registration, one-click confirmation, selection, exact PDF
    if ($code -eq 0 -and $Suites -in 'all', 'payments') { & node tests/payments.mjs; $code = $LASTEXITCODE } # EPOST-007 payment reconciliation
    if ($code -eq 0 -and $Suites -in 'all', 'mapping') { & node tests/mapping.mjs; $code = $LASTEXITCODE } # EPOST-007A/B column matching, payments file included
    if ($code -eq 0 -and $Suites -in 'all', 'commerce') { & node tests/commerce-api.mjs; $code = $LASTEXITCODE } # EPOST-MO-005 server limits and administration
    if ($code -eq 0 -and $Suites -in 'all', 'commerce') { & node tests/commerce-ui.mjs; $code = $LASTEXITCODE }  # EPOST-MO-005 browser journeys
} finally {
    Write-Host '[STEP] staging -> normal mode'
    $env:TARGET_URL = $null; $env:STAGING_KEY = $null
    # A network outage must not leave staging in test mode: try for up to about 5 minutes.
    for ($try = 1; $try -le 10; $try++) {
        & node $wrangler deploy --env="" | Out-Null
        $restore = $LASTEXITCODE
        if ($restore -eq 0) { break }
        Write-Host "[RETRY] normal-mode redeploy failed (attempt $try)"; Start-Sleep -Seconds 30
    }
    Pop-Location
    $env:CLOUDFLARE_API_TOKEN = $null; $env:CLOUDFLARE_ACCOUNT_ID = $null; $env:XDG_CONFIG_HOME = $null
}
# Edge propagation can take a while: poll (up to ~2 minutes) until the test outbox is refused.
$probe = $null
for ($i = 0; $i -lt 12; $i++) {
    Start-Sleep -Seconds 10
    $probe = $null
    try { $probe = Invoke-WebRequest -UseBasicParsing -Uri 'https://staging.epost.pk/api/_test/outbox?to=x@example.com' -Headers @{ 'x-epost-staging-key' = $key } } catch { }
    if (-not $probe) { break }
}
Write-Host "[CHECK] test outbox after restore: $(if ($probe) { "OPEN ($($probe.StatusCode)) - PROBLEM" } else { 'closed (good)' })"
if ($restore -ne 0) { Write-Host '[WARNING] normal-mode redeploy failed: redeploy staging NOW with epost-deploy.ps1'; exit 1 }
exit $code
