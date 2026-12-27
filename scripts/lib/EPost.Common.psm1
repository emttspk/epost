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

Export-ModuleMember -Function Get-EPostRowsWrittenToday, Initialize-EPostNative, Get-EPostIdentity, Get-EPostCredentialTarget, Get-EPostSecret, Set-EPostSecret, Remove-EPostSecret, New-EPostReport, Add-EPostCheck, Test-EPostReport
