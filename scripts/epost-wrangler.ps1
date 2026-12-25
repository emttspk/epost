# Wrangler with the ePost account only. Runs the preflight first and allows read-only commands only.
# Deployment is deliberately not implemented: it needs owner authorization (docs/DEPLOYMENT_GUARDRAILS.md).
Import-Module (Join-Path $PSScriptRoot 'lib\EPost.Common.psm1') -Force
$identity = Get-EPostIdentity
$command = ($args | Where-Object { $_ -notlike '-*' }) -join ' '
$readOnly = @('whoami', 'deployments list', 'deployments status', 'd1 list', 'r2 bucket list', 'pages project list', 'kv namespace list')
if ($readOnly -notcontains $command) { Write-Error "Blocked: '$command' is not on the read-only list."; exit 1 }
$shell = (Get-Process -Id $PID).Path
& $shell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'epost-cloudflare-preflight.ps1')
if ($LASTEXITCODE -ne 0) { exit 1 }
$env:CLOUDFLARE_API_TOKEN = Get-EPostSecret 'cf-read'
$env:CLOUDFLARE_ACCOUNT_ID = $identity.CfAccountId
$env:XDG_CONFIG_HOME = Join-Path $identity.AuthRoot 'wrangler'
$env:WRANGLER_SEND_METRICS = 'false'
try {
    Push-Location $identity.AppRoot
    & node (Join-Path $identity.AppRoot 'node_modules\wrangler\bin\wrangler.js') @args
    $code = $LASTEXITCODE
} finally {
    Pop-Location
    $env:CLOUDFLARE_API_TOKEN = $null; $env:CLOUDFLARE_ACCOUNT_ID = $null; $env:XDG_CONFIG_HOME = $null
}
exit $code
