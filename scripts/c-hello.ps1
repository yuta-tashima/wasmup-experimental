#requires -Version 5.1
<# Windows x64/ARM64 C/C++ trial. Every invocation creates a new retained sandbox.
   No dependencies beyond Windows PowerShell and Windows' inbox tar.exe.
   -ArchiveDirectory optionally supplies the two exact, already downloaded assets.
#>
[CmdletBinding()]
param([switch]$Plan, [string]$ArchiveDirectory)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$root = Split-Path -Parent $PSScriptRoot
$arm = $env:PROCESSOR_ARCHITECTURE -eq 'ARM64'
$sdkArch = if ($arm) { 'arm64' } else { 'x86_64' }
$runtimeArch = if ($arm) { 'aarch64' } else { 'x86_64' }
$pinFile = if ($arm) { 'official-pins-windows-arm64.json' } else { 'official-pins.json' }
$pins = Get-Content -LiteralPath (Join-Path $PSScriptRoot $pinFile) -Raw | ConvertFrom-Json
if ($arm -and $pins.platform -cne 'windows-arm64') { throw 'Invalid ARM64 manifest' }
$specs = @(
    @('wasi-sdk', '34', "wasi-sdk-34.0-$sdkArch-windows", '.tar.gz', 'WebAssembly/wasi-sdk', 'wasi-sdk-34'),
    @('wasmtime', '50.0.1', "wasmtime-v50.0.1-$runtimeArch-windows", '.zip', 'bytecodealliance/wasmtime', 'v50.0.1')
)
if ($pins.schemaVersion -ne 1 -or @($pins.assets).Count -ne 2) { throw 'Invalid pin manifest' }
$assets = @(foreach ($s in $specs) {
    $name = $s[2] + $s[3]
    $url = 'https://github.com/' + $s[4] + '/releases/download/' + $s[5] + '/' + $name
    $matchingPins = @($pins.assets | Where-Object { $_.name -ceq $s[0] -and $_.version -ceq $s[1] -and $_.archive -ceq $name -and $_.url -ceq $url })
    if ($matchingPins.Count -ne 1 -or $matchingPins[0].sha256 -cnotmatch '\A[0-9a-f]{64}\z') { throw "Missing unique official pin: $name" }
    $matchingPins[0]
})
if ($Plan) {
    [pscustomobject]@{ command = 'powershell.exe -NoProfile -File .\install.ps1 -Install'; assets = $assets; destination = '.sandbox/c-hello-<new GUID>'; extraction = 'Windows inbox tar.exe'; output = 'Hello from WASMUP' } | ConvertTo-Json -Depth 5
    exit 0
}
if ([Environment]::OSVersion.Platform -ne 'Win32NT' -or $env:PROCESSOR_ARCHITECTURE -notin @('AMD64','ARM64') -or $env:PROCESSOR_ARCHITEW6432 -eq 'ARM64' -or -not [Environment]::Is64BitProcess) { throw 'Requires native Windows x64 or ARM64 PowerShell' }
$tar = Join-Path $env:SystemRoot 'System32\tar.exe'
if (-not (Test-Path -LiteralPath $tar -PathType Leaf)) { throw 'Windows inbox tar.exe is required' }
$curl = Join-Path $env:SystemRoot 'System32\curl.exe'
if (-not $ArchiveDirectory -and -not (Test-Path -LiteralPath $curl -PathType Leaf)) { throw 'Windows inbox curl.exe is required (or supply -ArchiveDirectory)' }

# Keep directory ancestors open without FILE_SHARE_DELETE throughout the operation.
# Together with CreateNew files and an exclusive new run directory, this prevents
# ancestor rename/replacement while checking and extracting. Never follow reparse points.
Add-Type @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;
public static class WasmupDirectoryGuard {
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    static extern SafeFileHandle CreateFile(string p, uint a, uint s, IntPtr sa, uint c, uint f, IntPtr t);
    public static SafeFileHandle Open(string p) {
        var h = CreateFile(p, 0, 3, IntPtr.Zero, 3, 0x02200000, IntPtr.Zero);
        if (h.IsInvalid) throw new Win32Exception(Marshal.GetLastWin32Error());
        return h;
    }
}
'@
$guards = New-Object 'System.Collections.Generic.List[System.IDisposable]'
function Guard-Directory([string]$path) {
    $item = Get-Item -LiteralPath $path -Force
    if (-not $item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw "Redirected or non-directory path: $path" }
    $guards.Add([WasmupDirectoryGuard]::Open($path))
    $item = Get-Item -LiteralPath $path -Force
    if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Redirected path: $path" }
}
function New-GuardedDirectory([string]$path) {
    if (Test-Path -LiteralPath $path) { throw "Refusing existing destination: $path" }
    # Directory.CreateDirectory silently accepts existing paths; New-Item without
    # -Force instead fails on a collision. Parent is already guarded.
    $null = New-Item -ItemType Directory -Path $path
    Guard-Directory $path
}
function Write-NewText([string]$path, [string]$text) {
    $stream = [IO.File]::Open($path, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
    try { $bytes = [Text.Encoding]::UTF8.GetBytes($text); $stream.Write($bytes, 0, $bytes.Length) } finally { $stream.Dispose() }
}
function Check-Names($names, $verbose, [string]$top) {
    if ($names.Count -eq 0 -or $names.Count -gt 100000 -or $names.Count -ne $verbose.Count) { throw 'Archive listing count rejected' }
    $nodes = New-Object 'System.Collections.Generic.Dictionary[string,string]' ([StringComparer]::OrdinalIgnoreCase)
    for ($i = 0; $i -lt $names.Count; $i++) {
        $name = [string]$names[$i]
        # Read-only listing is provided by the same pinned Windows archiver used
        # for extraction. Reject every link and special type, rather than resolve it.
        if ($verbose[$i] -cnotmatch '\A[-d][rwx-]{9}\s') { throw "Archive link or special type rejected: $name" }
        if ($name.Length -gt 240 -or $name -cmatch '[^\x20-\x7e]|[\\<>:"|?*]' -or $name.StartsWith('/')) { throw "Unsafe archive name: $name" }
        $dir = $name.EndsWith('/')
        if ($dir -ne $verbose[$i].StartsWith('d')) { throw "Archive directory mismatch: $name" }
        $parts = $name.TrimEnd('/').Split('/')
        if ($parts[0] -cne $top) { throw "Unexpected archive root: $name" }
        for ($j = 0; $j -lt $parts.Count; $j++) {
            $part = $parts[$j]
            if (-not $part -or $part -match '[. ]$|\A(?:con|prn|aux|nul|com[0-9]|lpt[0-9]|conin\$|conout\$)(?:\.|$)') { throw "Unsafe Windows path: $name" }
            $key = ($parts[0..$j] -join '/')
            $kind = if ($j -lt $parts.Count - 1) { 'implicit' } elseif ($dir) { 'directory' } else { 'file' }
            if ($nodes.ContainsKey($key)) {
                $old = $nodes[$key].Split('|')
                if ($old[0] -cne $key -or $old[1] -eq 'file' -or ($j -eq $parts.Count - 1 -and ($old[1] -ne 'implicit' -or -not $dir))) { throw "Archive duplicate or path conflict: $name" }
                if ($kind -eq 'directory') { $nodes[$key] = $key + '|directory' }
            } else { $nodes.Add($key, $key + '|' + $kind) }
        }
    }
    return ,$nodes
}
try {
    $ancestors = @(); $cursor = [IO.DirectoryInfo]$root
    while ($null -ne $cursor) { $ancestors = @($cursor.FullName) + $ancestors; $cursor = $cursor.Parent }
    foreach ($path in $ancestors) { Guard-Directory $path }
    $sandbox = Join-Path $root '.sandbox'
    if (Test-Path -LiteralPath $sandbox) { Guard-Directory $sandbox } else { New-GuardedDirectory $sandbox }
    $run = Join-Path $sandbox ('c-hello-' + [Guid]::NewGuid().ToString())
    New-GuardedDirectory $run
    Write-Host "Retained run: $run"
    $download = Join-Path $run 'downloads'; New-GuardedDirectory $download
    $tools = Join-Path $run 'tools'; New-GuardedDirectory $tools
    $workspace = Join-Path $run 'workspace'; New-GuardedDirectory $workspace
    $reports = @()
    foreach ($asset in $assets) {
        $archive = Join-Path $download $asset.archive
        $out = [IO.File]::Open($archive, 'CreateNew', 'Write', 'None')
        try {
            if ($ArchiveDirectory) {
                $inputPath = Join-Path ([IO.Path]::GetFullPath($ArchiveDirectory)) $asset.archive
                $inputFile = [IO.File]::Open($inputPath, 'Open', 'Read', 'Read')
                try { $inputFile.CopyTo($out) } finally { $inputFile.Dispose() }
            } else {
                Write-Host "Downloading $($asset.archive)"
                $start = New-Object Diagnostics.ProcessStartInfo
                $start.FileName = $curl
                # URL is constrained to the exact reviewed asset above. Binary
                # stdout goes straight to our CreateNew stream; curl opens no file.
                $start.Arguments = '--fail --location --silent --show-error --proto =https --proto-redir =https --connect-timeout 30 --max-time 900 ' + $asset.url
                $start.UseShellExecute = $false
                $start.CreateNoWindow = $true
                $start.RedirectStandardOutput = $true
                $client = [Diagnostics.Process]::Start($start)
                try {
                    $client.StandardOutput.BaseStream.CopyTo($out)
                    $client.WaitForExit()
                    if ($client.ExitCode -ne 0) { throw "Download failed: curl exit $($client.ExitCode)" }
                } finally { $client.Dispose() }
            }
        } finally { $out.Dispose() }
        # Hold the exact archive read-only against writes/deletion through hash,
        # listing and extraction. A failed download is retained, never reused.
        $locked = [IO.File]::Open($archive, 'Open', 'Read', 'Read')
        try {
            Write-Host "Checking SHA256: $($asset.archive)"
            $sha = [Security.Cryptography.SHA256]::Create()
            try { $actual = ([BitConverter]::ToString($sha.ComputeHash($locked))).Replace('-', '').ToLowerInvariant() } finally { $sha.Dispose() }
            if ($actual -cne $asset.sha256) { throw "SHA256 mismatch: $($asset.archive)" }
            Write-Host "Checking native archive listings: $($asset.archive)"
            $names = @(& $tar -tf $archive)
            if ($LASTEXITCODE -ne 0) { throw 'Archive name listing failed' }
            $verbose = @(& $tar -tvf $archive)
            if ($LASTEXITCODE -ne 0) { throw 'Archive type listing failed' }
            $top = $asset.archive -replace '\.(tar\.gz|zip)$', ''
            $nodes = Check-Names $names $verbose $top
            $destination = Join-Path $tools $asset.name
            New-GuardedDirectory $destination
            Write-Host "Extracting: $($asset.archive)"
            & $tar -xkf $archive --no-same-owner --no-same-permissions -C $destination
            if ($LASTEXITCODE -ne 0) { throw "Extraction failed: $($asset.archive)" }
            $extracted = @(Get-ChildItem -LiteralPath $destination -Force -Recurse)
            if ($extracted.Count -ne $nodes.Count) { throw 'Extracted tree count mismatch' }
            foreach ($item in $extracted) {
                if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Extracted reparse point rejected' }
                $key = $item.FullName.Substring($destination.Length + 1).Replace('\', '/')
                if (-not $nodes.ContainsKey($key)) { throw "Unexpected extracted entry: $key" }
                $expectedDirectory = -not $nodes[$key].EndsWith('|file')
                if ($item.PSIsContainer -ne $expectedDirectory) { throw "Extracted type mismatch: $key" }
            }
            $reports += [pscustomobject]@{ archive = $asset.archive; sha256 = $actual; entries = $names.Count }
        } finally { $locked.Dispose() }
    }
    $clang = Join-Path $tools "wasi-sdk\wasi-sdk-34.0-$sdkArch-windows\bin\clang.exe"
    $sysroot = Join-Path $tools "wasi-sdk\wasi-sdk-34.0-$sdkArch-windows\share\wasi-sysroot"
    $wasmtime = Join-Path $tools "wasmtime\wasmtime-v50.0.1-$runtimeArch-windows\wasmtime.exe"
    $clangVersion = @(& $clang --version); if ($LASTEXITCODE -ne 0) { throw 'Clang version check failed' }
    $runtimeVersion = @(& $wasmtime --version); if ($LASTEXITCODE -ne 0 -or $runtimeVersion[0] -notmatch '\Awasmtime 50\.0\.1(?:\s|$)') { throw 'Wasmtime version check failed' }
    $source = Join-Path $workspace 'hello.c'
    $wasm = Join-Path $workspace 'hello.wasm'
    Write-NewText $source "#include <stdio.h>`nint main(void) { puts(`"Hello from WASMUP`"); return 0; }`n"
    & $clang --target=wasm32-wasip1 "--sysroot=$sysroot" $source -o $wasm
    if ($LASTEXITCODE -ne 0) { throw 'C compilation failed' }
    $output = @(& $wasmtime run $wasm)
    if ($LASTEXITCODE -ne 0 -or ($output -join "`n") -cne 'Hello from WASMUP') { throw 'Hello World output mismatch' }
    $clangCpp = Join-Path $tools "wasi-sdk\wasi-sdk-34.0-$sdkArch-windows\bin\clang++.exe"
    $cppVersion = @(& $clangCpp --version); if ($LASTEXITCODE -ne 0) { throw 'Clang++ version check failed' }
    $cppSource = Join-Path $workspace 'hello_cpp.cpp'
    $cppWasm = Join-Path $workspace 'hello_cpp.wasm'
    Write-NewText $cppSource ([IO.File]::ReadAllText((Join-Path $root 'hello_cpp.cpp')))
    & $clangCpp --target=wasm32-wasip1 "--sysroot=$sysroot" $cppSource -o $cppWasm
    if ($LASTEXITCODE -ne 0) { throw 'C++ compilation failed' }
    $cppOutput = @(& $wasmtime run $cppWasm)
    if ($LASTEXITCODE -ne 0 -or ($cppOutput -join "`n") -cne 'Hello from C++ WASMUP') { throw 'C++ Hello World output mismatch' }
    $report = [pscustomobject]@{ status = 'PASS'; run = $run; assets = $reports; clang = $clangVersion; clangCpp = $cppVersion; wasmtime = $runtimeVersion; output = $output; wasm = $wasm; cppOutput = $cppOutput; cppWasm = $cppWasm }
    if ($arm) { $report | Add-Member -NotePropertyName platform -NotePropertyValue 'windows-arm64' }
    Write-NewText (Join-Path $run 'result.json') ($report | ConvertTo-Json -Depth 5)
    Write-Output 'Hello from WASMUP'
    Write-Output 'Hello from C++ WASMUP'
    Write-Output "PASS: $run\result.json"
} finally {
    for ($i = $guards.Count - 1; $i -ge 0; $i--) { $guards[$i].Dispose() }
}
