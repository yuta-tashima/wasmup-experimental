#requires -Version 5.1
<#
.SYNOPSIS
Shows a read-only sandbox toolchain plan or verifies an explicit archive SHA256.
Installation is not implemented. Verification requires an independently trusted hash.
.EXAMPLE
powershell.exe -NoProfile -File scripts/sandbox-bootstrap.ps1 -Plan
.EXAMPLE
powershell.exe -NoProfile -File scripts/sandbox-bootstrap.ps1 -VerifyArchive -ArchivePath .\archive.zip -ExpectedSha256 <trusted-64-hex-SHA256>
#>
[CmdletBinding()]
param(
    [switch]$Plan,
    [switch]$VerifyArchive,
    [string]$ArchivePath,
    [string]$ExpectedSha256
)

if ($VerifyArchive.IsPresent) {
    if ($Plan.IsPresent) {
        throw 'FAIL: -Plan and -VerifyArchive cannot be combined.'
    }
    # Validate the caller-supplied pin before accessing the archive. Never infer a pin.
    if ($ExpectedSha256 -cnotmatch '\A[0-9a-fA-F]{64}\z') {
        throw 'FAIL: -ExpectedSha256 is required and must contain exactly 64 hexadecimal characters from an independently trusted source.'
    }
    if ([string]::IsNullOrWhiteSpace($ArchivePath)) {
        throw 'FAIL: -ArchivePath is required.'
    }

    try {
        $archive = Get-Item -LiteralPath $ArchivePath -Force -ErrorAction Stop
        if ($archive -isnot [System.IO.FileInfo]) {
            throw 'Archive path must identify a filesystem file.'
        }
        $actualSha256 = (Get-FileHash -LiteralPath $archive.FullName -Algorithm SHA256 -ErrorAction Stop).Hash
        if ($actualSha256 -cnotmatch '\A[0-9a-fA-F]{64}\z') {
            throw 'No SHA256 could be computed for the archive.'
        }
    } catch {
        throw ('FAIL: Unable to read archive for SHA256 verification: ' + $_.Exception.Message)
    }

    $matches = $actualSha256 -ieq $ExpectedSha256
    [pscustomobject][ordered]@{
        mode = 'VerifyArchive'
        readOnly = $true
        archivePath = $archive.FullName
        expectedSha256 = $ExpectedSha256.ToUpperInvariant()
        actualSha256 = $actualSha256.ToUpperInvariant()
        status = $(if ($matches) { 'PASS' } else { 'FAIL' })
        notice = 'Compared only against the caller-supplied expected SHA256; this does not establish the trustworthiness of that value. No installation is performed.'
    } | ConvertTo-Json -Depth 3
    if (-not $matches) { exit 1 }
    exit 0
}

if ($PSBoundParameters.ContainsKey('ArchivePath') -or $PSBoundParameters.ContainsKey('ExpectedSha256')) {
    throw 'FAIL: -ArchivePath and -ExpectedSha256 require -VerifyArchive.'
}

if (-not $Plan.IsPresent) {
    throw 'Usage: powershell.exe -NoProfile -File scripts/sandbox-bootstrap.ps1 -Plan OR -VerifyArchive -ArchivePath <path> -ExpectedSha256 <trusted-64-hex-SHA256>'
}

$projectRoot = Split-Path -Parent $PSScriptRoot
$sandboxRoot = Join-Path $projectRoot '.sandbox'
$toolchainsRoot = Join-Path $sandboxRoot 'toolchains'
$items = @(
    @{
        Name = 'wasi-sdk'
        Version = '34'
        Url = 'https://github.com/WebAssembly/wasi-sdk/releases/download/wasi-sdk-34/wasi-sdk-34.0-x86_64-windows.tar.gz'
        Archive = 'wasi-sdk-34.0-x86_64-windows.tar.gz'
        Directory = 'wasi-sdk-34.0-x86_64-windows'
        Executable = 'bin\clang.exe'
    },
    @{
        Name = 'wasmtime'
        Version = '50.0.1'
        Url = 'https://github.com/bytecodealliance/wasmtime/releases/download/v50.0.1/wasmtime-v50.0.1-x86_64-windows.zip'
        Archive = 'wasmtime-v50.0.1-x86_64-windows.zip'
        Directory = 'wasmtime-v50.0.1-x86_64-windows'
        Executable = 'wasmtime.exe'
    }
)

# Local, reviewed release metadata only. Never fetch or infer pins at runtime.
$pins = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'official-pins.json') -Raw -ErrorAction Stop | ConvertFrom-Json -ErrorAction Stop
if ($pins.schemaVersion -ne 1 -or @($pins.assets).Count -ne $items.Count) {
    throw 'FAIL: Unsupported official pin manifest.'
}
$toolchains = @(
    foreach ($item in $items) {
        $matchingPins = @($pins.assets | Where-Object {
            $_.name -ceq $item.Name -and $_.version -ceq $item.Version -and
            $_.archive -ceq $item.Archive -and $_.url -ceq $item.Url
        })
        if ($matchingPins.Count -ne 1 -or $matchingPins[0].sha256 -cnotmatch '\A[0-9a-f]{64}\z') {
            throw ('FAIL: Missing, ambiguous or invalid official pin for ' + $item.Archive)
        }
        $pin = $matchingPins[0]
        $destination = Join-Path $toolchainsRoot $item.Name
        $expected = Join-Path (Join-Path $destination $item.Directory) $item.Executable
        $archivePath = Join-Path $toolchainsRoot $item.Archive
        [pscustomobject][ordered]@{
            name = $item.Name
            version = $item.Version
            url = $item.Url
            archive = $item.Archive
            archivePath = $archivePath
            archiveExists = Test-Path -LiteralPath $archivePath -PathType Leaf
            destination = $destination
            expectedExecutable = $expected
            executableExists = Test-Path -LiteralPath $expected -PathType Leaf
            sha256 = $pin.sha256
            sha256Source = $pin.source
            sha256CheckedOn = $pins.checkedOn
            sha256Status = 'RECORDED - upstream release asset digest; local archive not verified'
        }
    }
)

[pscustomobject][ordered]@{
    mode = 'Plan'
    readOnly = $true
    projectRoot = $projectRoot
    sandboxRoot = $sandboxRoot
    toolchainsRoot = $toolchainsRoot
    workspace = Join-Path $sandboxRoot 'workspace'
    logs = Join-Path $sandboxRoot 'logs'
    toolchains = $toolchains
    installationStatus = 'Not implemented; safe extraction and destination guards still required'
    notice = 'Existence checks only; archives and executables are not verified. No downloads, writes, extraction, deletion, PATH changes, commits, or pushes are performed.'
} | ConvertTo-Json -Depth 5
