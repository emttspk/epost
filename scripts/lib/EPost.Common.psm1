# Shared ePost.pk identity and credential access. Identifiers only; secret values live in Windows Credential Manager.
Set-StrictMode -Version 2
$ErrorActionPreference = 'Stop'

$script:AppRoot = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
$script:Identity = [pscustomobject]@{
    Brand         = 'ePost.pk'
    AppRoot       = $script:AppRoot
    ExpectedRoot  = 'D:\ePost\epost-app'
    AuthRoot      = 'D:\ePost\.auth'
    GitHubOwner   = 'emttspk'
    GitHubRepo    = 'emttspk/epost'
    OriginUrl     = 'https://github.com/emttspk/epost.git'
    CfAccountId   = 'dd397cd2f671b5ece7e36218146efc98'
    CfZone        = 'epost.pk'
    # Owner decision 2026-12-25 (asked explicitly during EPOST-002A-FINAL): "Public is approved" for emttspk/epost. Set to $false to require a private repository again.
    PublicRepositoryApproved = $true
}
$script:CredentialNames = @{
    'github'    = 'ePost/github-fine-grained-token'
    'cf-read'   = 'ePost/cloudflare-EPOST-CF-READ'
    'cf-deploy' = 'ePost/cloudflare-EPOST-CF-DEPLOY'
    'resend-admin' = 'ePost/resend-setup-key'
}

function Get-EPostIdentity { $script:Identity }

function Initialize-EPostNative {
    if ('EPost.CredStore' -as [type]) { return }
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
namespace EPost {
  public static class CredStore {
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public struct CREDENTIAL {
      public int Flags; public int Type; public string TargetName; public string Comment;
      public System.Runtime.InteropServices.ComTypes.FILETIME LastWritten;
      public int CredentialBlobSize; public IntPtr CredentialBlob; public int Persist;
      public int AttributeCount; public IntPtr Attributes; public string TargetAlias; public string UserName;
    }
    [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool CredRead(string target, int type, int flags, out IntPtr credential);
    [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool CredWrite(ref CREDENTIAL credential, int flags);
    [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool CredDelete(string target, int type, int flags);
    [DllImport("advapi32.dll")] static extern void CredFree(IntPtr buffer);
    public static string Read(string target) {
      IntPtr pointer;
      if (!CredRead(target, 1, 0, out pointer)) return null;
      try {
        CREDENTIAL c = (CREDENTIAL)Marshal.PtrToStructure(pointer, typeof(CREDENTIAL));
        return c.CredentialBlobSize == 0 ? "" : Marshal.PtrToStringUni(c.CredentialBlob, c.CredentialBlobSize / 2);
      } finally { CredFree(pointer); }
    }
    public static void Write(string target, string secret) {
      CREDENTIAL c = new CREDENTIAL();
      c.Type = 1; c.Persist = 2; c.TargetName = target; c.UserName = "epost";
      c.CredentialBlobSize = secret.Length * 2;
      c.CredentialBlob = Marshal.StringToCoTaskMemUni(secret);
      try { if (!CredWrite(ref c, 0)) throw new System.ComponentModel.Win32Exception(); }
      finally { Marshal.ZeroFreeCoTaskMemUnicode(c.CredentialBlob); }
    }
    public static bool Delete(string target) { return CredDelete(target, 1, 0); }
  }
}
'@
}

function Get-EPostCredentialTarget([ValidateSet('github', 'cf-read', 'cf-deploy', 'resend-admin')][string]$Name) { $script:CredentialNames[$Name] }

# Returns the secret, or $null. Callers must never print it.
function Get-EPostSecret([ValidateSet('github', 'cf-read', 'cf-deploy', 'resend-admin')][string]$Name) {
    Initialize-EPostNative
    [EPost.CredStore]::Read((Get-EPostCredentialTarget $Name))
}
function Set-EPostSecret([ValidateSet('github', 'cf-read', 'cf-deploy', 'resend-admin')][string]$Name, [string]$Value) {
    Initialize-EPostNative
    [EPost.CredStore]::Write((Get-EPostCredentialTarget $Name), $Value)
}
function Remove-EPostSecret([ValidateSet('github', 'cf-read', 'cf-deploy', 'resend-admin')][string]$Name) {
    Initialize-EPostNative
    [EPost.CredStore]::Delete((Get-EPostCredentialTarget $Name))
}

# Preflight bookkeeping: every check is reported, any failure makes the whole preflight fail.
function New-EPostReport { New-Object System.Collections.ArrayList }
function Add-EPostCheck($Report, [string]$Name, [bool]$Ok, [string]$Detail = '') {
    [void]$Report.Add([pscustomobject]@{ Check = $Name; Ok = $Ok })
    $mark = if ($Ok) { 'PASS' } else { 'FAIL' }
    Write-Host ("[{0}] {1} {2}" -f $mark, $Name, $Detail)
}
function Test-EPostReport($Report) { @($Report | Where-Object { -not $_.Ok }).Count -eq 0 }

# Rows written today (UTC) by every Durable Object of the ePost account. The Workers Free plan allows 100,000 a day for staging AND production together;
# beyond it no data object starts until 00:00 UTC, so sign-in on the live site stops too (happened on 2026-12-26 after repeated staging runs).
# Returns -1 when the figure cannot be read.
function Get-EPostRowsWrittenToday {
    $identity = Get-EPostIdentity
    $day = (Get-Date).ToUniversalTime().ToString('yyyy-MM-dd')
    $query = 'query{viewer{accounts(filter:{accountTag:"' + $identity.CfAccountId + '"}){durableObjectsPeriodicGroups(limit:10,filter:{date_geq:"' + $day + '"}){sum{rowsWritten}}}}}'
    try {
        $reply = Invoke-RestMethod -Method Post -Uri 'https://api.cloudflare.com/client/v4/graphql' -Headers @{ Authorization = "Bearer $(Get-EPostSecret 'cf-read')" } -ContentType 'application/json' -Body (@{ query = $query } | ConvertTo-Json)
        if ($reply.errors) { return -1 }
        $total = 0; foreach ($group in @($reply.data.viewer.accounts[0].durableObjectsPeriodicGroups)) { if ($group) { $total += [long]$group.sum.rowsWritten } }
        return $total
    } catch { return -1 }
}

# Today's use of every Workers Free limit (EPOST-LAUNCH-001A), split into production, staging and the account total, from Cloudflare's own
# analytics with the read-only token. Returns $null when any figure cannot be read: an unknown figure is never treated as zero.
function Get-EPostUsageToday {
    $identity = Get-EPostIdentity
    $token = Get-EPostSecret 'cf-read'
    if (-not $token) { return $null }
    $headers = @{ Authorization = "Bearer $token" }
    $api = 'https://api.cloudflare.com/client/v4'
    $day = (Get-Date).ToUniversalTime().ToString('yyyy-MM-dd')
    $f = 'limit:1000,filter:{date_geq:"' + $day + '"}'
    $query = 'query{viewer{accounts(filter:{accountTag:"' + $identity.CfAccountId + '"}){' +
        "w: workersInvocationsAdaptive($f){sum{requests} dimensions{scriptName}} " +
        "d: durableObjectsInvocationsAdaptiveGroups($f){sum{requests} dimensions{scriptName}} " +
        "p: durableObjectsPeriodicGroups($f){sum{duration rowsRead rowsWritten} dimensions{namespaceId}} " +
        "s: durableObjectsSqlStorageGroups($f){max{storedBytes} dimensions{namespaceId}} " +
        "k: kvOperationsAdaptiveGroups($f){sum{requests} dimensions{actionType namespaceId}} " +
        "b: kvStorageAdaptiveGroups($f){max{byteCount} dimensions{namespaceId}}}}}"
    try {
        [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
        $reply = Invoke-RestMethod -Method Post -Uri "$api/graphql" -Headers $headers -ContentType 'application/json' -Body (@{ query = $query } | ConvertTo-Json)
        if ($reply.errors) { return $null }
        $namespaces = @((Invoke-RestMethod -Uri "$api/accounts/$($identity.CfAccountId)/workers/durable_objects/namespaces?per_page=100" -Headers $headers).result)
        $manifest = Get-Content (Join-Path $identity.AppRoot 'docs\PROJECT_ISOLATION.json') -Raw | ConvertFrom-Json
    } catch { return $null }
    $scope = @{}; foreach ($n in $namespaces) { $scope[$n.id] = $n.script }
    $kvScope = @{ ($manifest.kv.epost) = 'epost'; ($manifest.kv.'epost-staging') = 'epost-staging' }
    $use = @{}
    $add = { param($metric, $worker, $value) if (-not $use.ContainsKey($metric)) { $use[$metric] = @{ production = 0.0; staging = 0.0; account = 0.0 } }
        $use[$metric].account += $value
        if ($worker -eq 'epost') { $use[$metric].production += $value } elseif ($worker -eq 'epost-staging') { $use[$metric].staging += $value } }
    $a = $reply.data.viewer.accounts[0]
    foreach ($m in 'Worker requests', 'Durable Object requests', 'Durable Object duration (GB-s)', 'SQLite rows read', 'SQLite rows written', 'SQLite stored bytes', 'KV reads', 'KV writes', 'KV deletes', 'KV lists', 'KV stored bytes') { & $add $m '' 0 }
    foreach ($g in @($a.w)) { if ($g) { & $add 'Worker requests' $g.dimensions.scriptName $g.sum.requests } }
    foreach ($g in @($a.d)) { if ($g) { & $add 'Durable Object requests' $g.dimensions.scriptName $g.sum.requests } }
    foreach ($g in @($a.p)) { if ($g) { $w = $scope[$g.dimensions.namespaceId]
        & $add 'Durable Object duration (GB-s)' $w $g.sum.duration; & $add 'SQLite rows read' $w $g.sum.rowsRead; & $add 'SQLite rows written' $w $g.sum.rowsWritten } }
    foreach ($g in @($a.s)) { if ($g) { & $add 'SQLite stored bytes' $scope[$g.dimensions.namespaceId] $g.max.storedBytes } }
    $kvName = @{ read = 'KV reads'; write = 'KV writes'; delete = 'KV deletes'; list = 'KV lists' }
    foreach ($g in @($a.k)) { if ($g -and $kvName.ContainsKey($g.dimensions.actionType)) { & $add $kvName[$g.dimensions.actionType] $kvScope[$g.dimensions.namespaceId] $g.sum.requests } }
    foreach ($g in @($a.b)) { if ($g) { & $add 'KV stored bytes' $kvScope[($g.dimensions.namespaceId -replace '-', '')] $g.max.byteCount } }
    return $use
}

Export-ModuleMember -Function Get-EPostUsageToday, Get-EPostRowsWrittenToday, Initialize-EPostNative, Get-EPostIdentity, Get-EPostCredentialTarget, Get-EPostSecret, Set-EPostSecret, Remove-EPostSecret, New-EPostReport, Add-EPostCheck, Test-EPostReport
