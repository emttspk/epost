# Read-only DNS and zone-configuration backup for epost.pk (EPOST-003). Writes JSON OUTSIDE the repository. Prints no credential values.
param(
    [ValidateSet('read', 'deploy')][string]$Purpose = 'read',
    [string]$OutDir = 'D:\ePost\planning\EPOST-003\backups',
    [string]$Label = 'manual'
)
Import-Module (Join-Path $PSScriptRoot 'lib\EPost.Common.psm1') -Force
$identity = Get-EPostIdentity
$token = Get-EPostSecret $(if ($Purpose -eq 'deploy') { 'cf-deploy' } else { 'cf-read' })
if (-not $token) { Write-Error 'No Cloudflare credential stored. Run epost-set-credential.ps1 first.'; exit 1 }
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$headers = @{ Authorization = "Bearer $token" }
$api = 'https://api.cloudflare.com/client/v4'
function Get-All($path) {
    $items = @(); $page = 1
    do {
        $r = Invoke-RestMethod -Uri "$api$path$(if ($path -match '\?') { '&' } else { '?' })per_page=100&page=$page" -Headers $headers
        $items += @($r.result); $page++
    } while ($r.result_info -and $page -le $r.result_info.total_pages)
    $items
}
$zones = @(Get-All "/zones?name=$($identity.CfZone)&account.id=$($identity.CfAccountId)")
if ($zones.Count -ne 1) { Write-Error "Expected exactly one zone $($identity.CfZone) in the ePost account; found $($zones.Count)."; exit 1 }
$zoneId = $zones[0].id
$backup = [ordered]@{
    taken_at = (Get-Date).ToUniversalTime().ToString('o'); label = $Label; account_id = $identity.CfAccountId; zone = $identity.CfZone; zone_id = $zoneId
    zone_info = $zones[0]
    dns_records = @(Get-All "/zones/$zoneId/dns_records")
}
foreach ($part in @(@('settings', "/zones/$zoneId/settings"), @('workers_routes', "/zones/$zoneId/workers/routes"), @('workers_scripts', "/accounts/$($identity.CfAccountId)/workers/scripts"), @('pages_projects', "/accounts/$($identity.CfAccountId)/pages/projects"), @('workers_domains', "/accounts/$($identity.CfAccountId)/workers/domains"))) {
    try { $backup[$part[0]] = @(Get-All $part[1]) } catch { $backup[$part[0]] = "unavailable (HTTP $([int]$_.Exception.Response.StatusCode)); token lacks that read permission" }
}
New-Item -ItemType Directory -Force $OutDir | Out-Null
$file = Join-Path $OutDir ("dns-backup-{0}-{1}.json" -f $Label, (Get-Date -Format 'yyyyMMdd-HHmmss'))
$backup | ConvertTo-Json -Depth 20 | Set-Content -Path $file -Encoding UTF8
Write-Host "DNS BACKUP: $($backup.dns_records.Count) records saved to $file"
$backup.dns_records | ForEach-Object { '{0,-6} {1,-28} proxied={2} {3}' -f $_.type, $_.name, $_.proxied, $(if ($_.type -eq 'TXT') { '(content saved to file)' } else { $_.content }) }
