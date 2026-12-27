# EPOST-006B read-only isolation audit. Lists every Cloudflare resource the ePost credentials can see and checks that each one
# belongs to the ePost account and matches docs/PROJECT_ISOLATION.md. Changes nothing. Prints names and IDs only: never a secret
# value, a DNS TXT value or a credential. Writes the full sanitized inventory OUTSIDE the repository.
# Example: powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\epost-isolation-audit.ps1 -Purpose read
param(
    [ValidateSet('read', 'deploy')][string]$Purpose = 'read',
    [string]$OutDir = 'D:\ePost\planning\EPOST-006B\audit'
)
Import-Module (Join-Path $PSScriptRoot 'lib\EPost.Common.psm1') -Force
$identity = Get-EPostIdentity
$report = New-EPostReport
$expected = Get-Content (Join-Path $identity.AppRoot 'docs\PROJECT_ISOLATION.json') -Raw | ConvertFrom-Json
$token = Get-EPostSecret $(if ($Purpose -eq 'deploy') { 'cf-deploy' } else { 'cf-read' })
if (-not $token) { Write-Host '[STOP] No ePost Cloudflare credential stored. There is no fallback account.'; exit 1 }
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$headers = @{ Authorization = "Bearer $token" }
$api = 'https://api.cloudflare.com/client/v4'
$acct = $identity.CfAccountId
function Get-All($path) {
    # The Pages API refuses the per_page parameter.
    if ($path -match '/pages/projects') { return @((Invoke-RestMethod -Uri "$api$path" -Headers $headers).result) }
    $items = @(); $page = 1
    do {
        $r = Invoke-RestMethod -Uri "$api$path$(if ($path -match '\?') { '&' } else { '?' })per_page=100&page=$page" -Headers $headers
        $items += @($r.result); $page++
    } while ($r.result_info -and $r.result_info.PSObject.Properties['total_pages'] -and $page -le $r.result_info.total_pages)
    $items
}
function Try-Get($path) { try { , @(Get-All $path) } catch { "unavailable (HTTP $([int]$_.Exception.Response.StatusCode))" } }
function Try-One($path) { try { (Invoke-RestMethod -Uri "$api$path" -Headers $headers).result } catch { "unavailable (HTTP $([int]$_.Exception.Response.StatusCode))" } }
function Names($list, $prop) { if ($list -is [string]) { $list } else { @($list | ForEach-Object { $_.$prop } | Sort-Object) } }

$inv = [ordered]@{ taken_at = (Get-Date).ToUniversalTime().ToString('o'); purpose = $Purpose; account_id = $acct }
$accounts = Try-Get '/accounts'
if ($accounts -is [string]) { $inv.accounts_visible = $accounts } else { $inv.accounts_visible = @($accounts | ForEach-Object { $_.id }) }
if ($accounts -isnot [string]) { Add-EPostCheck $report 'token sees only the ePost Cloudflare account' (@($inv.accounts_visible | Where-Object { $_ -ne $acct }).Count -eq 0 -and @($inv.accounts_visible).Count -ge 1) "accounts: $(@($inv.accounts_visible).Count)" }
# Exactly one person may sign in to the account (the owner). Only the count is printed: addresses never reach logs or the inventory.
$members = Try-Get "/accounts/$acct/members"
if ($members -is [string]) { $inv.member_count = $members } else { $inv.member_count = @($members).Count }
Add-EPostCheck $report 'Cloudflare account has exactly one member (the owner)' ($members -isnot [string] -and @($members).Count -eq [int]$expected.cloudflare_member_count) "members: $($inv.member_count)"
$zones = @(Get-All '/zones')
$inv.zones = @($zones | ForEach-Object { [ordered]@{ name = $_.name; id = $_.id; account = $_.account.id } })
Add-EPostCheck $report 'only zone epost.pk, in the ePost account' ($zones.Count -eq 1 -and $zones[0].name -eq $identity.CfZone -and $zones[0].account.id -eq $acct) "zones: $($zones.Count)"
$zoneId = if ($zones.Count -ge 1) { ($zones | Where-Object { $_.name -eq $identity.CfZone } | Select-Object -First 1).id } else { '' }

$scripts = Try-Get "/accounts/$acct/workers/scripts"
$inv.workers = Names $scripts 'id'
if ($scripts -isnot [string]) { Add-EPostCheck $report 'Workers are exactly the ePost Workers' ((@($inv.workers) -join ',') -eq ((@($expected.workers) | Sort-Object) -join ',')) ($inv.workers -join ', ') }
$inv.worker_detail = [ordered]@{}
foreach ($w in @($expected.workers)) {
    $bindings = Try-One "/accounts/$acct/workers/scripts/$w/settings"
    $secrets = Try-Get "/accounts/$acct/workers/scripts/$w/secrets"
    $schedules = Try-One "/accounts/$acct/workers/scripts/$w/schedules"
    $b = if ($bindings -is [string]) { $bindings } else { @($bindings.bindings | ForEach-Object { [ordered]@{ name = $_.name; type = $_.type; id = $(if ($_.PSObject.Properties['namespace_id']) { $_.namespace_id } elseif ($_.PSObject.Properties['class_name']) { $_.class_name } else { '' }) } }) }
    $inv.worker_detail[$w] = [ordered]@{ bindings = $b; secret_names = (Names $secrets 'name'); schedules = $(if ($schedules -is [string]) { $schedules } else { @($schedules.schedules | ForEach-Object { $_.cron }) }) }
    if ($bindings -isnot [string]) {
        $kv = @($bindings.bindings | Where-Object { $_.type -eq 'kv_namespace' } | ForEach-Object { $_.namespace_id })
        Add-EPostCheck $report "$w KV binding is its own namespace" ((@($kv) -join ',') -eq $expected.kv.$w) ($kv -join ',')
        $foreign = @($bindings.bindings | Where-Object { $_.type -notin @($expected.allowed_binding_types) })
        Add-EPostCheck $report "$w has no unexpected binding types (D1, R2, queues, services)" ($foreign.Count -eq 0) (@($foreign | ForEach-Object { $_.type }) -join ',')
    }
    if ($schedules -isnot [string]) { Add-EPostCheck $report "$w has no scheduled trigger (summaries off)" (@($schedules.schedules).Count -eq 0) }
    if ($secrets -isnot [string]) {
        $unexpected = @($inv.worker_detail[$w].secret_names | Where-Object { $_ -notin @($expected.secret_names) })
        Add-EPostCheck $report "$w secret names are all ePost settings" ($unexpected.Count -eq 0) ($unexpected -join ',')
    }
}
Add-EPostCheck $report 'staging and production use different customer data stores' ($expected.kv.'epost-staging' -ne $expected.kv.epost) 'KV differs; Durable Objects are per-Worker namespaces'
$kvList = Try-Get "/accounts/$acct/storage/kv/namespaces"
if ($kvList -is [string]) { $inv.kv_namespaces = $kvList } else {
    $inv.kv_namespaces = @($kvList | ForEach-Object { [ordered]@{ id = $_.id; title = $_.title } })
    Add-EPostCheck $report 'KV namespaces are exactly the two ePost namespaces' ((@($kvList | ForEach-Object { $_.id } | Sort-Object) -join ',') -eq ((@($expected.kv.PSObject.Properties | ForEach-Object { $_.Value }) | Sort-Object) -join ',')) "$(@($kvList).Count)"
}
$do = Try-Get "/accounts/$acct/workers/durable_objects/namespaces"
$inv.durable_object_namespaces = if ($do -is [string]) { $do } else { @($do | ForEach-Object { [ordered]@{ id = $_.id; name = $_.name; script = $_.script; class = $_.class } }) }
if ($do -isnot [string]) { Add-EPostCheck $report 'Durable Object namespaces belong to ePost Workers only' (@($do | Where-Object { $_.script -notin @($expected.workers) }).Count -eq 0) "$(@($do).Count) namespaces" }
foreach ($part in @(@('d1_databases', "/accounts/$acct/d1/database"), @('r2_buckets', "/accounts/$acct/r2/buckets"), @('queues', "/accounts/$acct/queues"), @('pages_projects', "/accounts/$acct/pages/projects"), @('hyperdrive', "/accounts/$acct/hyperdrive/configs"))) {
    $v = Try-Get $part[1]
    if ($v -is [string]) { $inv[$part[0]] = $v; continue }
    if ($part[0] -eq 'r2_buckets') { $v = @($v | ForEach-Object { $_.buckets }) }
    $names = @($v | Where-Object { $_ } | ForEach-Object { if ($_.PSObject.Properties['name']) { $_.name } elseif ($_.PSObject.Properties['queue_name']) { $_.queue_name } else { $_.id } })
    $inv[$part[0]] = $names
    # Resources that pre-date ePost, are bound to no ePost Worker and await an owner decision are listed in the manifest: WARN, not FAIL.
    $known = @(); if ($expected.unbound_pending_owner.PSObject.Properties[$part[0]]) { $known = @($expected.unbound_pending_owner.($part[0])) }
    $unknown = @($names | Where-Object { $_ -notin $known })
    Add-EPostCheck $report "no unaccounted $($part[0]) (ePost binds none)" ($unknown.Count -eq 0) "$($names.Count) found$(if ($unknown.Count) { ': ' + ($unknown -join ', ') })"
    foreach ($n in @($names | Where-Object { $_ -in $known })) { Write-Host "[WARN] $($part[0]) '$n' is in the ePost account, bound to no Worker, created before ePost; owner decision pending (docs/PROJECT_ISOLATION.md)" }
}
$domains = Try-Get "/accounts/$acct/workers/domains"
$inv.custom_domains = if ($domains -is [string]) { $domains } else { @($domains | ForEach-Object { [ordered]@{ hostname = $_.hostname; service = $_.service; environment = $_.environment } }) }
if ($domains -isnot [string]) {
    $bad = @($domains | Where-Object { $expected.custom_domains.($_.hostname) -ne $_.service })
    Add-EPostCheck $report 'custom domains route only to the matching ePost Worker' ($bad.Count -eq 0 -and @($domains).Count -eq @($expected.custom_domains.PSObject.Properties).Count) (@($domains | ForEach-Object { "$($_.hostname)->$($_.service)" }) -join ', ')
}
if ($zoneId) {
    $routes = Try-Get "/zones/$zoneId/workers/routes"
    $inv.zone_routes = if ($routes -is [string]) { $routes } else { @($routes | ForEach-Object { [ordered]@{ pattern = $_.pattern; script = $_.script } }) }
    $dns = Try-Get "/zones/$zoneId/dns_records"
    $inv.dns = if ($dns -is [string]) { $dns } else { @($dns | ForEach-Object { [ordered]@{ type = $_.type; name = $_.name; proxied = $_.proxied; target = $(if ($_.type -in 'TXT') { '(not recorded)' } else { $_.content }) } }) }
    if ($dns -isnot [string]) {
        $pattern = '(?i)' + ((@($expected.forbidden_project_names) + @($expected.forbidden_hosts) | ForEach-Object { [regex]::Escape($_) -replace '\\ ', '[\s-]?' }) -join '|')
        $legacy = @($dns | Where-Object { $_.content -match $pattern })
        Add-EPostCheck $report 'no DNS record points at a legacy project' ($legacy.Count -eq 0) "$(@($dns).Count) records"
    }
}
New-Item -ItemType Directory -Force $OutDir | Out-Null
$file = Join-Path $OutDir ("isolation-inventory-{0}-{1}.json" -f $Purpose, (Get-Date -Format 'yyyyMMdd-HHmmss'))
$inv | ConvertTo-Json -Depth 12 | Set-Content -Path $file -Encoding UTF8
Write-Host "[INFO] inventory saved to $file (outside the repository)"
foreach ($k in @($inv.Keys)) { if ($inv[$k] -is [string] -and $inv[$k] -like 'unavailable*') { Write-Host "[INFO] $k $($inv[$k]); this token lacks that read permission (the other ePost token may have it)" } }
if (Test-EPostReport $report) { Write-Host 'ISOLATION AUDIT: PASS'; exit 0 }
Write-Host 'ISOLATION AUDIT: FAIL - do not deploy until every resource is accounted for.'
exit 1
