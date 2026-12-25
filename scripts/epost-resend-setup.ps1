# Configures the ePost sending domain at Resend and in Cloudflare DNS, creates a sending-only key and stores it as a Worker secret.
# Needs: the temporary Resend setup key (epost-set-credential.ps1 -Name resend-admin) and the ePost Cloudflare deploy credential.
# Safety: DNS records are only ADDED (never changed or removed); an existing record with a different value stops the script. DNS is backed up first.
# Never prints a key. -RevokeSetupKey (run last) deletes the temporary setup key at Resend and from this computer.
param(
    [string]$Domain = 'mail.epost.pk',
    [string]$From = 'ePost.pk <no-reply@mail.epost.pk>',
    [switch]$SkipWorkerSecrets,
    [switch]$RevokeSetupKey
)
Import-Module (Join-Path $PSScriptRoot 'lib\EPost.Common.psm1') -Force
$identity = Get-EPostIdentity
$shell = (Get-Process -Id $PID).Path
function Fail($t) { Write-Host "[STOP] $t"; exit 1 }
$setup = Get-EPostSecret 'resend-admin'
if (-not $setup) { Fail 'No Resend setup key stored. Run: epost-set-credential.ps1 -Name resend-admin' }
$rh = @{ Authorization = "Bearer $setup"; 'Content-Type' = 'application/json' }
function Resend($method, $path, $body) {
    Start-Sleep -Milliseconds 700   # provider limit: 2 requests per second
    $args2 = @{ Method = $method; Uri = "https://api.resend.com$path"; Headers = $rh; UseBasicParsing = $true }
    if ($body) { $args2.Body = ($body | ConvertTo-Json -Depth 6) }
    Invoke-RestMethod @args2
}

if ($RevokeSetupKey) {
    $keys = (Resend 'GET' '/api-keys').data
    $mine = @($keys | Where-Object { $_.name -eq 'epost-setup' })
    foreach ($k in $mine) { Resend 'DELETE' "/api-keys/$($k.id)" | Out-Null }
    Remove-EPostSecret 'resend-admin' | Out-Null
    Write-Host "[OK] setup key revoked at Resend ($($mine.Count) matching) and removed from this computer."
    exit 0
}

& $shell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'epost-cloudflare-preflight.ps1') -Environment production -Purpose deploy
if ($LASTEXITCODE -ne 0) { Fail 'Cloudflare preflight failed.' }

# 1. the sending domain at Resend (a dedicated subdomain: the apex, its Firebase mail records and SPF are never touched)
$domains = (Resend 'GET' '/domains').data
$d = @($domains | Where-Object { $_.name -eq $Domain }) | Select-Object -First 1
if (-not $d) { Write-Host "[STEP] creating Resend domain $Domain"; $d = Resend 'POST' '/domains' @{ name = $Domain } }
$detail = Resend 'GET' "/domains/$($d.id)"
Write-Host "[INFO] Resend domain status: $($detail.status); records required: $(@($detail.records).Count)"

# 2. DNS backup, then add only what is missing
& $shell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'epost-dns-backup.ps1') -Purpose deploy -Label 'pre-resend'
if ($LASTEXITCODE -ne 0) { Fail 'DNS backup failed; nothing was changed.' }
$cf = @{ Authorization = "Bearer $(Get-EPostSecret 'cf-deploy')"; 'Content-Type' = 'application/json' }
$zone = '9afdef6cb3b0d4f9dbfba0a67e2649cf'
foreach ($r in @($detail.records)) {
    $name = if ($r.name -like '*epost.pk') { $r.name } else { "$($r.name).epost.pk" }
    $type = $r.type
    if ($type -notin @('MX', 'TXT', 'CNAME')) { Fail "unexpected record type $type" }
    $existing = (Invoke-RestMethod -Headers $cf -Uri "https://api.cloudflare.com/client/v4/zones/$zone/dns_records?type=$type&name=$([uri]::EscapeDataString($name))").result
    $want = ([string]$r.value).Trim('"')
    $same = @($existing | Where-Object { ([string]$_.content).Trim('"') -eq $want })
    if ($same.Count) { Write-Host "[SKIP] $type $name already present"; continue }
    if (@($existing).Count -and $type -ne 'TXT') { Fail "$type $name already exists with a different value; not overwriting." }
    if (@($existing).Count -and $type -eq 'TXT') { Write-Host "[INFO] other TXT records exist at $name; adding ours alongside (not replacing)" }
    $payload = @{ type = $type; name = $name; content = $r.value; ttl = 1; proxied = $false }
    if ($type -eq 'MX') { $payload.priority = [int]$r.priority }
    Invoke-RestMethod -Method Post -Headers $cf -Uri "https://api.cloudflare.com/client/v4/zones/$zone/dns_records" -Body ($payload | ConvertTo-Json) | Out-Null
    Write-Host "[ADDED] $type $name"
}

# 3. ask Resend to verify and wait (DNS can take a few minutes)
Resend 'POST' "/domains/$($d.id)/verify" | Out-Null
$status = ''
for ($i = 0; $i -lt 30; $i++) {
    $status = (Resend 'GET' "/domains/$($d.id)").status
    Write-Host "[WAIT] domain status: $status"
    if ($status -eq 'verified') { break }
    Start-Sleep -Seconds 20
}
if ($status -ne 'verified') { Fail "Domain not verified yet (status $status). Re-run this script in a few minutes; it is safe to repeat." }

# 4. a sending-only key limited to this domain, stored as a Worker secret (never printed, never saved to disk)
if (-not $SkipWorkerSecrets) {
    $old = @((Resend 'GET' '/api-keys').data | Where-Object { $_.name -eq 'epost-worker-send' })
    foreach ($k in $old) { Resend 'DELETE' "/api-keys/$($k.id)" | Out-Null }   # rotate: only our own send key
    $key = Resend 'POST' '/api-keys' @{ name = 'epost-worker-send'; permission = 'sending_access'; domain_id = $d.id }
    if (-not $key -or -not $key.token) { Fail 'Resend did not return a sending key (response had no token).' }
    $env:CLOUDFLARE_API_TOKEN = Get-EPostSecret 'cf-deploy'; $env:CLOUDFLARE_ACCOUNT_ID = $identity.CfAccountId
    $env:XDG_CONFIG_HOME = Join-Path $identity.AuthRoot 'wrangler'; $env:WRANGLER_SEND_METRICS = 'false'; $env:WRANGLER_HIDE_BANNER = 'true'
    try {
        Push-Location $identity.AppRoot
        $wrangler = Join-Path $identity.AppRoot 'node_modules\wrangler\bin\wrangler.js'
        foreach ($target in @('staging', 'production')) {
            [string[]]$envArgs = if ($target -eq 'production') { @('--env', 'production') } else { @('--env=') }
            foreach ($pair in @(@('RESEND_API_KEY', $key.token), @('MAIL_FROM', $From))) {
                $secretName = $pair[0]; $secretValue = [string]$pair[1]
                $wranglerOut = $secretValue | & node $wrangler secret put $secretName @envArgs 2>&1
                if ($LASTEXITCODE -ne 0) {
                    # wrangler never echoes the value; still strip anything that looks like a key before showing the reason
                    $why = (($wranglerOut | Out-String) -replace 're_[A-Za-z0-9_]+', 're_***').Trim()
                    Write-Host "[DETAIL] $($why.Substring(0, [Math]::Min(700, $why.Length)))"
                    Fail "could not set $secretName on $target"
                }
            }
            Write-Host "[OK] RESEND_API_KEY and MAIL_FROM set on the $target Worker"
        }
    } finally { Pop-Location; $env:CLOUDFLARE_API_TOKEN = $null; $env:CLOUDFLARE_ACCOUNT_ID = $null; $env:XDG_CONFIG_HOME = $null; $key = $null }
}
Write-Host '[DONE] Sending domain verified. Public registration is still CLOSED (REGISTRATION_MODE is a separate decision).'
