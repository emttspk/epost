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
$configOk = (Test-Path $config) -and ((Get-Content $config -Raw) -match ('"account_id"\s*:\s*"' + $identity.CfAccountId + '"'))
Add-EPostCheck $report 'wrangler.jsonc account ID' $configOk
$wrangler = Join-Path $root 'node_modules\wrangler\package.json'
$version = if (Test-Path $wrangler) { (Get-Content $wrangler -Raw | ConvertFrom-Json).version } else { '' }
$pinned = (Get-Content (Join-Path $root 'package.json') -Raw | ConvertFrom-Json).devDependencies.wrangler
Add-EPostCheck $report 'Wrangler version' ($version -and $version -eq $pinned) $version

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
