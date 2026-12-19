#requires -Version 5.1
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path -LiteralPath $csc)) { throw "C# compiler not found: $csc" }
$source = Join-Path $root 'src\helper\Program.cs'
$output = Join-Path $root 'bin\dsh-shot-helper.exe'
if (-not (Test-Path -LiteralPath (Split-Path -Parent $output))) {
    New-Item -ItemType Directory -Path (Split-Path -Parent $output) | Out-Null
}
& $csc /nologo /optimize+ /target:exe /platform:anycpu /codepage:65001 /utf8output `
    "/out:$output" `
    /reference:System.dll /reference:System.Drawing.dll /reference:System.Windows.Forms.dll `
    $source
if ($LASTEXITCODE -ne 0) { throw "csc failed with exit code $LASTEXITCODE" }

# Files created inside some sandboxed workspaces inherit a Low Mandatory
# Integrity Label. Windows then starts the helper at Low integrity, where UIPI
# silently blocks ShowWindow / minimize on the Medium-integrity DSH window.
# The helper must run at Medium integrity to control that window.
& icacls $output /setintegritylevel Medium | Out-Null
if ($LASTEXITCODE -ne 0) { throw "icacls failed to set Medium integrity on $output" }

Get-Item -LiteralPath $output | Select-Object FullName, Length, LastWriteTime
