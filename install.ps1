#requires -Version 5.1
<#
.SYNOPSIS
Installs and verifies an isolated C/C++ WASMUP toolchain when explicitly selected.
.EXAMPLE
powershell.exe -NoProfile -File .\install.ps1 -Install
.EXAMPLE
powershell.exe -NoProfile -File .\install.ps1 -Plan
.EXAMPLE
powershell.exe -NoProfile -File .\install.ps1 -Help
#>
[CmdletBinding(PositionalBinding = $false)]
param(
    [switch]$Plan,
    [switch]$Help,
    [switch]$Install,
    [string]$ArchiveDirectory,
    [string]$SelectToolchain,
    [string]$UserDirectory
)

$ErrorActionPreference = 'Stop'

if (([int]$Plan.IsPresent + [int]$Help.IsPresent + [int]$Install.IsPresent + [int]$PSBoundParameters.ContainsKey('SelectToolchain')) -gt 1) {
    throw 'Choose one mode: -Plan, -Help, -Install, or -SelectToolchain.'
}
if ($PSBoundParameters.ContainsKey('UserDirectory') -and (-not $PSBoundParameters.ContainsKey('SelectToolchain') -or [string]::IsNullOrWhiteSpace($UserDirectory))) { throw '-UserDirectory requires -SelectToolchain and a nonempty path.' }
if ($PSBoundParameters.ContainsKey('SelectToolchain') -and [string]::IsNullOrWhiteSpace($SelectToolchain)) { throw '-SelectToolchain requires a successful run directory.' }
if ($PSBoundParameters.ContainsKey('ArchiveDirectory') -and (-not $Install.IsPresent -or [string]::IsNullOrWhiteSpace($ArchiveDirectory))) {
    throw '-ArchiveDirectory requires -Install and a nonempty directory path.'
}

# Reuse the verified implementation, including all destination and archive guards.
# Resolve relative to this checkout, even when invoked from another directory.
if ($PSBoundParameters.ContainsKey('SelectToolchain')) {
    $node = (Get-Command node.exe -CommandType Application -ErrorAction Stop).Source
    $options = @('setup-user', $SelectToolchain)
    if ($PSBoundParameters.ContainsKey('UserDirectory')) { $options += @('--user-directory', $UserDirectory) }
    & $node "$PSScriptRoot\cli.mjs" @options
    if ($LASTEXITCODE -ne 0) { throw 'User selection failed; any partial setup is retained.' }
    return
}
if ($Install.IsPresent) {
    $options = @{}
    if ($PSBoundParameters.ContainsKey('ArchiveDirectory')) { $options.ArchiveDirectory = $ArchiveDirectory }
    & "$PSScriptRoot\scripts\c-hello.ps1" @options
    return
}

# No arguments show read-only help; installation always requires -Install.
$mode = if ($Plan.IsPresent) { 'Plan' } else { 'Help' }
$quotedRoot = "'" + $PSScriptRoot.Replace("'", "''") + "'"

Write-Output @"
WASMUP Windows setup - $mode (read-only)

Install and verify C and C++ Hello World (run in Windows PowerShell)
  Set-Location -LiteralPath $quotedRoot
  powershell.exe -NoProfile -File .\install.ps1 -Install

Requires native Windows x64 or ARM64, Windows PowerShell 5.1 or later, inbox tar.exe and curl.exe,
and HTTPS access to GitHub. No administrator or Node.js installation is needed.
Uses pinned WASI SDK 34 and Wasmtime 50.0.1 from scripts/official-pins.json.
Checks SHA256 and native archive names/types before extracting into a fresh
.sandbox/c-hello-<GUID>/; rejects links, unsafe names and redirected directories.
Existing files are preserved; every success or failure is retained. No deletion
or PATH changes occur. The existing .toolchains directory is not accessed.
Expected output: Hello from WASMUP, Hello from C++ WASMUP, then a PASS receipt.

Optional: -Install -ArchiveDirectory 'C:\path\to\archives' copies the two exact
archives into the fresh run and verifies them (no download or curl.exe needed).
No arguments and -Help show this help. -Plan also lists pinned assets without
writes, downloads, extraction or tool execution. A plan is not a readiness check.
Modes cannot be combined. See C-HELLO.md for details and focused offline tests.

C/C++ isolated installation. With Node.js, select the successful run explicitly:
  node .\cli.mjs --toolchain-root '.sandbox\c-hello-<GUID>' doctor
  node .\cli.mjs --toolchain-root '.sandbox\c-hello-<GUID>' run .\hello.c
  node .\cli.mjs --toolchain-root '.sandbox\c-hello-<GUID>' run .\hello_cpp.cpp
Clean Windows x64 verification remains outstanding. Do not use bootstrap.ps1
or npm link for this workflow.

Optional persistent per-user selection (requires Node.js):
  .\install.ps1 -SelectToolchain '<successful-run-directory>'
Creates a NEW directory at LOCALAPPDATA\WASMUP with selection.json and activate.ps1.
Dot-source the printed activation command in each PowerShell session, then use
  wasmup doctor
  wasmup run .\hello.c
No profile or PATH edits. Activation refuses an existing wasmup command.
Keep this checkout, Node.js and the selected run in place. Existing setup is
never replaced; -UserDirectory '<fresh-absolute-directory>' selects another location.
"@
if ($Plan.IsPresent) { & "$PSScriptRoot\scripts\c-hello.ps1" -Plan }
