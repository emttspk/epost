# Sets one Worker secret on the ePost Worker (staging or production) with the ePost deploy credential. Never prints values, never writes them to Git.
#   -Generate   creates a random value (used for STAGING_KEY) and keeps a copy in Windows Credential Manager ("ePost/worker-<NAME>-<env>")
#   otherwise   the value is typed into a masked popup (RESEND_API_KEY) or a normal popup (ADMIN_EMAILS, MAIL_FROM); it is never a command argument.
# Example: powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\epost-worker-secret.ps1 -Name RESEND_API_KEY -Environment production
param(
    [Parameter(Mandatory = $true)][ValidateSet('STAGING_KEY', 'ADMIN_EMAILS', 'RESEND_API_KEY', 'MAIL_FROM', 'REGISTRATION_MODE', 'REGISTRATION_ALLOWLIST')][string]$Name,
    [ValidateSet('staging', 'production')][string]$Environment = 'staging',
    [switch]$Generate,
    [switch]$Delete, # removes a non-secret setting (REGISTRATION_MODE / REGISTRATION_ALLOWLIST) from the Worker
    [string]$Value   # non-secret settings only (REGISTRATION_MODE: closed|allowlist|open, REGISTRATION_ALLOWLIST, MAIL_FROM, ADMIN_EMAILS); never use for keys
)
Import-Module (Join-Path $PSScriptRoot 'lib\EPost.Common.psm1') -Force
$identity = Get-EPostIdentity
$shell = (Get-Process -Id $PID).Path
& $shell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'epost-cloudflare-preflight.ps1') -Environment $Environment -Purpose deploy
if ($LASTEXITCODE -ne 0) { Write-Host '[STOP] Cloudflare preflight failed.'; exit 1 }
Initialize-EPostNative
$target = "ePost/worker-$Name-$Environment"
if ($Delete) {
    if ($Name -notin 'REGISTRATION_MODE', 'REGISTRATION_ALLOWLIST') { Write-Host '[STOP] -Delete is only for the registration settings.'; exit 1 }
    $value = $null
} elseif ($Value) {
    if ($Name -notin 'REGISTRATION_MODE', 'REGISTRATION_ALLOWLIST', 'MAIL_FROM', 'ADMIN_EMAILS') { Write-Host '[STOP] -Value is only for non-secret settings.'; exit 1 }
    if ($Name -eq 'ADMIN_EMAILS' -and @($Value -split ',' | Where-Object { $_.Trim() -notmatch '^[^\s@,]+@[^\s@,]+\.[A-Za-z]{2,}$' }).Count -gt 0) { Write-Host '[STOP] ADMIN_EMAILS must be a comma-separated list of e-mail addresses.'; exit 1 }
    if ($Name -eq 'REGISTRATION_MODE' -and $Value -notin 'closed', 'allowlist', 'open') { Write-Host '[STOP] REGISTRATION_MODE must be closed, allowlist or open.'; exit 1 }
    $value = $Value.Trim()
} elseif ($Generate) {
    $bytes = New-Object byte[] 32; [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
    $value = [Convert]::ToBase64String($bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_')
} else {
    Add-Type -AssemblyName System.Windows.Forms; Add-Type -AssemblyName System.Drawing
    $form = New-Object System.Windows.Forms.Form
    $form.Text = 'ePost.pk - Worker setting'; $form.Size = New-Object System.Drawing.Size(520, 190); $form.StartPosition = 'CenterScreen'; $form.TopMost = $true; $form.FormBorderStyle = 'FixedDialog'; $form.MaximizeBox = $false
    $label = New-Object System.Windows.Forms.Label; $label.Text = "Enter the value for $Name ($Environment)"; $label.Location = New-Object System.Drawing.Point(12, 12); $label.Size = New-Object System.Drawing.Size(480, 40)
    $box = New-Object System.Windows.Forms.TextBox; $box.UseSystemPasswordChar = ($Name -eq 'RESEND_API_KEY'); $box.Location = New-Object System.Drawing.Point(12, 58); $box.Size = New-Object System.Drawing.Size(480, 24)
    $ok = New-Object System.Windows.Forms.Button; $ok.Text = 'Save'; $ok.Location = New-Object System.Drawing.Point(316, 100); $ok.DialogResult = [System.Windows.Forms.DialogResult]::OK
    $cancel = New-Object System.Windows.Forms.Button; $cancel.Text = 'Cancel'; $cancel.Location = New-Object System.Drawing.Point(410, 100); $cancel.DialogResult = [System.Windows.Forms.DialogResult]::Cancel
    $form.AcceptButton = $ok; $form.CancelButton = $cancel; $form.Controls.AddRange(@($label, $box, $ok, $cancel)); $form.Add_Shown({ $box.Focus() })
    $result = $form.ShowDialog(); $value = $box.Text.Trim(); $box.Text = ''; $form.Dispose()
    if ($result -ne [System.Windows.Forms.DialogResult]::OK -or -not $value) { Write-Host 'Cancelled; nothing changed.'; exit 1 }
}
$env:CLOUDFLARE_API_TOKEN = Get-EPostSecret 'cf-deploy'
$env:CLOUDFLARE_ACCOUNT_ID = $identity.CfAccountId
$env:XDG_CONFIG_HOME = Join-Path $identity.AuthRoot 'wrangler'
$env:WRANGLER_SEND_METRICS = 'false'; $env:WRANGLER_HIDE_BANNER = 'true'
try {
    Push-Location $identity.AppRoot
    $arguments = @('secret', $(if ($Delete) { 'delete' } else { 'put' }), $Name); if ($Environment -eq 'production') { $arguments += @('--env', 'production') } else { $arguments += '--env=' }
    if ($Delete) { & node (Join-Path $identity.AppRoot 'node_modules\wrangler\bin\wrangler.js') @arguments | Out-Null } else { $value | & node (Join-Path $identity.AppRoot 'node_modules\wrangler\bin\wrangler.js') @arguments | Out-Null }
    $code = $LASTEXITCODE
} finally { Pop-Location; $env:CLOUDFLARE_API_TOKEN = $null; $env:CLOUDFLARE_ACCOUNT_ID = $null; $env:XDG_CONFIG_HOME = $null }
if ($code -ne 0) { Write-Host "[STOP] wrangler could not set $Name (exit $code)."; exit 1 }
if ($Generate) { [EPost.CredStore]::Write($target, $value) }
$value = $null
Write-Host "[OK] $Name $(if ($Delete) { 'removed from' } else { 'set on' }) the $Environment Worker$(if ($Generate) { "; a copy is stored locally as '$target'" })."
