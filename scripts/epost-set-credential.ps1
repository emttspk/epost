# Owner-run: stores or removes an ePost token in Windows Credential Manager.
# The token is pasted into a masked popup window: never pass it as an argument, put it in a chat, or save it to a file.
# Run: powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\epost-set-credential.ps1 -Name github
param(
    [Parameter(Mandatory = $true)][ValidateSet('github', 'cf-read', 'cf-deploy', 'resend-admin')][string]$Name,
    [switch]$Remove
)
Import-Module (Join-Path $PSScriptRoot 'lib\EPost.Common.psm1') -Force
$target = Get-EPostCredentialTarget $Name
if ($Remove) {
    if (Remove-EPostSecret $Name) { Write-Host "Removed '$target'." } else { Write-Host "Nothing stored under '$target'." }
    exit 0
}

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$form = New-Object System.Windows.Forms.Form
$form.Text = 'ePost.pk - store token'
$form.Size = New-Object System.Drawing.Size(520, 190)
$form.StartPosition = 'CenterScreen'
$form.TopMost = $true
$form.FormBorderStyle = 'FixedDialog'
$form.MaximizeBox = $false
$label = New-Object System.Windows.Forms.Label
$label.Text = "Paste the complete token for:`n$target"
$label.Location = New-Object System.Drawing.Point(12, 12)
$label.Size = New-Object System.Drawing.Size(480, 40)
$box = New-Object System.Windows.Forms.TextBox
$box.UseSystemPasswordChar = $true
$box.Location = New-Object System.Drawing.Point(12, 58)
$box.Size = New-Object System.Drawing.Size(480, 24)
$ok = New-Object System.Windows.Forms.Button
$ok.Text = 'Store'
$ok.Location = New-Object System.Drawing.Point(316, 100)
$ok.DialogResult = [System.Windows.Forms.DialogResult]::OK
$cancel = New-Object System.Windows.Forms.Button
$cancel.Text = 'Cancel'
$cancel.Location = New-Object System.Drawing.Point(410, 100)
$cancel.DialogResult = [System.Windows.Forms.DialogResult]::Cancel
$form.AcceptButton = $ok
$form.CancelButton = $cancel
$form.Controls.AddRange(@($label, $box, $ok, $cancel))
$form.Add_Shown({ $box.Focus() })
$result = $form.ShowDialog()
$plain = $box.Text.Trim()
$box.Text = ''
$form.Dispose()
if ($result -ne [System.Windows.Forms.DialogResult]::OK) { Write-Host 'Cancelled; nothing was stored.'; exit 1 }
if ($plain.Length -lt 20) { Write-Error 'That does not look like a complete token; nothing was stored.'; exit 1 }
Set-EPostSecret $Name $plain
$plain = $null
Write-Host "Stored under '$target'. Now run: powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\epost-preflight.ps1 -ForPush"
