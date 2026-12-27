# Shows how much of today's shared Cloudflare database limit is used (staging + production together). Read-only; prints counts only.
# Exit code: 0 below 50 %, 2 from 50 % (no staging tests), 3 from 80 % (tell the owner; large imports stop by themselves), 1 unknown.
# Example: powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\epost-quota.ps1
param([int]$DailyLimit = 100000) # Workers Free: 100,000 rows written a day, reset at 00:00 UTC
Import-Module (Join-Path $PSScriptRoot 'lib\EPost.Common.psm1') -Force
$written = Get-EPostRowsWrittenToday
if ($written -lt 0) { Write-Host '[UNKNOWN] the usage could not be read; treat the limit as used up'; exit 1 }
$percent = [math]::Round(100 * $written / $DailyLimit, 1)
$left = (Get-Date).ToUniversalTime().Date.AddDays(1) - (Get-Date).ToUniversalTime()
Write-Host "[QUOTA] $written of $DailyLimit rows written today ($percent %); resets in $([int][math]::Floor($left.TotalHours)) h $($left.Minutes) min (00:00 UTC)"
if ($percent -ge 80) { Write-Host '[WARN] over 80 %: no test or deployment traffic; inform the owner'; exit 3 }
if ($percent -ge 50) { Write-Host '[HOLD] over 50 %: staging tests stay off until the reset'; exit 2 }
Write-Host '[OK] staging tests may run'; exit 0
