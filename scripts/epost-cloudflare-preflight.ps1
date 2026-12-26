# Fail-closed identity check before any Cloudflare operation. Prints no credential values.
param(
    [ValidateSet('staging', 'production')][string]$Environment = 'staging',
    [ValidateSet('read', 'deploy')][string]$Purpose = 'read'
)
Import-Module (Join-Path $PSScriptRoot 'lib\EPost.Common.psm1') -Force
$identity = Get-EPostIdentity
$report = New-EPostReport
$root = $identity.AppRoot

Add-EPostCheck $report 'workspace' ($root -eq $identity.ExpectedRoot) $root
Write-Host "[INFO] environment=$Environment purpose=$Purpose"
$inherited = @('CLOUDFLARE_API_KEY', 'CLOUDFLARE_EMAIL', 'CF_API_KEY', 'CF_API_TOKEN', 'CF_EMAIL', 'CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID') | Where-Object { [Environment]::GetEnvironmentVariable($_) }
Add-EPostCheck $report 'no inherited Cloudflare variables' (-not $inherited) (@($inherited) -join ', ')

$config = Join-Path $root 'wrangler.jsonc'
$raw = if (Test-Path $config) { Get-Content $config -Raw } else { '' }
# EPOST-006B: EVERY account_id (staging and production) must be the ePost account; one wrong value anywhere fails the preflight.
$accountIds = @([regex]::Matches($raw, '"account_id"\s*:\s*"([^"]*)"') | ForEach-Object { $_.Groups[1].Value })
$configOk = $accountIds.Count -ge 2 -and @($accountIds | Where-Object { $_ -ne $identity.CfAccountId }).Count -eq 0
Add-EPostCheck $report 'wrangler.jsonc account ID' $configOk "$($accountIds.Count) account_id value(s)"
$manifestPath = Join-Path $root 'docs\PROJECT_ISOLATION.json'
$manifestOk = Test-Path $manifestPath
Add-EPostCheck $report 'isolation manifest present' $manifestOk
if ($manifestOk) {
    $manifest = Get-Content $manifestPath -Raw | ConvertFrom-Json
    Add-EPostCheck $report 'manifest names the ePost account' ($manifest.cloudflare_account_id -eq $identity.CfAccountId)
    $names = @([regex]::Matches($raw, '"name"\s*:\s*"(epost[^"]*)"') | ForEach-Object { $_.Groups[1].Value } | Sort-Object -Unique)
    Add-EPostCheck $report 'Worker names match the manifest' (($names -join ',') -eq ((@($manifest.workers) | Sort-Object) -join ',')) ($names -join ', ')
    $kvIds = @([regex]::Matches($raw, '"binding"\s*:\s*"EPOST_FORMS"\s*,\s*"id"\s*:\s*"([0-9a-f]+)"') | ForEach-Object { $_.Groups[1].Value })
    $kvOk = $kvIds.Count -eq 2 -and $kvIds[0] -eq $manifest.kv.'epost-staging' -and $kvIds[1] -eq $manifest.kv.epost -and $kvIds[0] -ne $kvIds[1]
    Add-EPostCheck $report 'KV namespaces match the manifest; staging and production data stores differ' $kvOk
    $extra = @('d1_databases', 'r2_buckets', 'queues', 'services', 'triggers', 'hyperdrive', 'analytics_engine_datasets', 'dispatch_namespaces', 'mtls_certificates') | Where-Object { $raw -match ('"' + $_ + '"') }
    Add-EPostCheck $report 'no unapproved bindings or triggers in wrangler.jsonc' (-not $extra) (@($extra) -join ', ')
}
$wrangler = Join-Path $root 'node_modules\wrangler\package.json'
$version = if (Test-Path $wrangler) { (Get-Content $wrangler -Raw | ConvertFrom-Json).version } else { '' }
$pinned = (Get-Content (Join-Path $root 'package.json') -Raw | ConvertFrom-Json).devDependencies.wrangler
Add-EPostCheck $report 'Wrangler version' ($version -and $version -eq $pinned) $version

# Fail fast: a local failure stops here, before any credential is read or any network request is made.
if (-not (Test-EPostReport $report)) { Write-Host 'CLOUDFLARE PREFLIGHT: FAIL - no resource-changing command may run. There is no fallback account.'; exit 1 }
$name = if ($Purpose -eq 'deploy') { 'cf-deploy' } else { 'cf-read' }
$token = Get-EPostSecret $name
Add-EPostCheck $report 'credential available' ([bool]$token) (Get-EPostCredentialTarget $name)
if ($token) {
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $headers = @{ Authorization = "Bearer $token" }
    $api = 'https://api.cloudflare.com/client/v4'
    try {
        try { $verify = Invoke-RestMethod -Uri "$api/user/tokens/verify" -Headers $headers }
        catch { $verify = Invoke-RestMethod -Uri "$api/accounts/$($identity.CfAccountId)/tokens/verify" -Headers $headers }
        Add-EPostCheck $report 'token active' ($verify.result.status -eq 'active')
        $zones = @((Invoke-RestMethod -Uri "$api/zones" -Headers $headers).result)
        $foreign = @($zones | Where-Object { $_.account.id -ne $identity.CfAccountId -or $_.name -ne $identity.CfZone })
        Add-EPostCheck $report 'token scope is limited to epost.pk' ($foreign.Count -eq 0) "visible zones: $($zones.Count)"
        $zone = @($zones | Where-Object { $_.name -eq $identity.CfZone -and $_.account.id -eq $identity.CfAccountId })
        $zoneId = if ($zone.Count -eq 1) { $zone[0].id } else { '' }
        Add-EPostCheck $report 'zone in expected account' ($zone.Count -eq 1) "zone_id=$zoneId"
    } catch {
        Add-EPostCheck $report 'Cloudflare API' $false "request failed (HTTP $([int]$_.Exception.Response.StatusCode))"
    }
}
if (Test-EPostReport $report) { Write-Host 'CLOUDFLARE PREFLIGHT: PASS'; exit 0 }
Write-Host 'CLOUDFLARE PREFLIGHT: FAIL - no resource-changing command may run. There is no fallback account.'
exit 1
