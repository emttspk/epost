# Repository-local git credential helper. Answers only for https://github.com/emttspk/epost.git.
# "quit=1" stops git from falling back to any other stored account.
param([string]$Operation)
if ($Operation -ne 'get') { exit 0 }
Import-Module (Join-Path $PSScriptRoot 'lib\EPost.Common.psm1') -Force
$identity = Get-EPostIdentity
$request = @{}
while ($null -ne ($line = [Console]::In.ReadLine()) -and $line -ne '') {
    $key, $value = $line -split '=', 2
    $request[$key] = $value
}
$token = Get-EPostSecret 'github'
if ($request['protocol'] -ne 'https' -or $request['host'] -ne 'github.com' -or $request['path'] -ne ($identity.GitHubRepo + '.git') -or -not $token) {
    [Console]::Out.Write("quit=1`n")
    exit 0
}
[Console]::Out.Write("username=x-access-token`npassword=$token`n")
