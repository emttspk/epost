# Shows today's use of every shared Cloudflare limit (staging + production together). Read-only; prints counts only.
# Exit code: 0 all below 50 %, 2 from 50 % (no staging tests), 3 from 80 % (tell the owner; suspend nonessential work), 1 unknown.
# The highest of all limits decides. Limits: Workers Free, https://developers.cloudflare.com/workers/platform/limits/ (read 2027-01-02).
# -Usage takes figures from a JSON file instead of Cloudflare, to rehearse an exhausted limit without consuming anything.
# Example: powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\epost-quota.ps1
param([string]$Usage = '')
Import-Module (Join-Path $PSScriptRoot 'lib\EPost.Common.psm1') -Force
$limits = [ordered]@{
    'Worker requests' = 100000; 'Durable Object requests' = 100000; 'Durable Object duration (GB-s)' = 13000
    'SQLite rows read' = 5000000; 'SQLite rows written' = 100000; 'SQLite stored bytes' = 5GB
    'KV reads' = 100000; 'KV writes' = 1000; 'KV deletes' = 1000; 'KV lists' = 1000; 'KV stored bytes' = 1GB
}
if ($Usage) {
    $given = Get-Content $Usage -Raw | ConvertFrom-Json
    $use = @{}; foreach ($name in $limits.Keys) { if (-not $given.PSObject.Properties[$name]) { $use = $null; break }; $use[$name] = @{ account = [double]$given.$name; production = [double]$given.$name; staging = 0.0 } }
} else { $use = Get-EPostUsageToday }
if ($null -eq $use) { Write-Host '[UNKNOWN] the usage could not be read; treat the limits as used up'; exit 1 }
$highest = 0.0; $which = ''
foreach ($name in $limits.Keys) {
    $u = $use[$name]
    $percent = [math]::Round(100 * $u.account / $limits[$name], 1)
    if ($percent -gt $highest) { $highest = $percent; $which = $name }
    Write-Host ("{0,-32} {1,14:N0} of {2,14:N0}  {3,5:N1} %   production {4,12:N0}   staging {5,12:N0}" -f $name, $u.account, $limits[$name], $percent, $u.production, $u.staging)
}
$left = (Get-Date).ToUniversalTime().Date.AddDays(1) - (Get-Date).ToUniversalTime()
Write-Host "[QUOTA] highest: $which at $highest %; daily limits reset in $([int][math]::Floor($left.TotalHours)) h $($left.Minutes) min (00:00 UTC)"
if ($highest -ge 80) { Write-Host '[WARN] over 80 %: no test or nonessential work; inform the owner'; exit 3 }
if ($highest -ge 50) { Write-Host '[HOLD] over 50 %: staging tests stay off until the reset; assess before any nonessential work'; exit 2 }
Write-Host '[OK] staging tests may run'; exit 0
