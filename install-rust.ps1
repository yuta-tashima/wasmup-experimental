#requires -Version 5.1
[CmdletBinding(DefaultParameterSetName='Plan')]
param(
    [Parameter(ParameterSetName='Plan')][switch]$Plan,
    [Parameter(Mandatory=$true,ParameterSetName='Install')][switch]$Install
)
$ErrorActionPreference = 'Stop'
$rustupVersion = '1.29.2'
$rustVersion = '1.99.1'
$arm = $env:PROCESSOR_ARCHITECTURE -eq 'ARM64'
$hostTriple = if ($arm) { 'aarch64-pc-windows-msvc' } else { 'x86_64-pc-windows-gnu' }
$target = 'wasm32-wasip1'
$initUrl = "https://static.rust-lang.org/rustup/archive/$rustupVersion/$hostTriple/rustup-init.exe"
$initHash = if ($arm) { '58005a321c5dcb9c4457c0a13bb5d6a56a5793efaef429004edaa1db33019b59' } else { 'd2845ad914acf5add202100c0a7ddf19ab1c3e52521e12841bafff13888e49bb' }
$manifestUrl = "https://static.rust-lang.org/dist/channel-rust-$rustVersion.toml"
$manifestHash = 'fb152be80975c194aa5fc684b2aec3a6e14e2b855efe2faa4e5f8ae6e590f463'
$root = $PSScriptRoot
$sandbox = Join-Path $root '.sandbox'
$toolchain = "$rustVersion-$hostTriple"
Write-Output "Rustup: $rustupVersion ($hostTriple)"
Write-Output "Rust: $toolchain; target: $target"
Write-Output "Bootstrap URL: $initUrl"
Write-Output "Bootstrap SHA256: $initHash"
Write-Output "Manifest URL: $manifestUrl"
Write-Output "Manifest SHA256: $manifestHash"
Write-Output 'Destination: .sandbox/rust-setup-<unique-id>; no existing toolchains or persistent PATH changes.'
if (-not $Install) { Write-Output 'PLAN ONLY: no files written or downloads performed.'; return }

if ($env:OS -ne 'Windows_NT' -or $env:PROCESSOR_ARCHITECTURE -notin @('AMD64','ARM64') -or $env:PROCESSOR_ARCHITEW6432 -eq 'ARM64' -or -not [Environment]::Is64BitProcess) {
    throw 'This experimental installer requires native Windows x64 or ARM64 PowerShell.'
}
function Assert-OrdinaryDirectory([string]$Path) {
    $item = Get-Item -LiteralPath $Path -Force
    if (-not $item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw "Not an ordinary directory: $Path"
    }
}
for ($parent = Get-Item -LiteralPath $root; $null -ne $parent; $parent = $parent.Parent) {
    Assert-OrdinaryDirectory $parent.FullName
}
if (-not (Test-Path -LiteralPath $sandbox)) { New-Item -ItemType Directory -Path $sandbox | Out-Null }
Assert-OrdinaryDirectory $sandbox
$run = Join-Path $sandbox ('rust-setup-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $run | Out-Null
Write-Output "Retained run: $run"
# Match the first application on PATH; Get-Command can return multiple matches.
$curl = (Get-Command curl.exe -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
if (-not $curl -or -not (Test-Path -LiteralPath $curl -PathType Leaf)) { throw 'curl.exe not found.' }
Write-Output "Selected curl: $curl"
function Download-Verified([string]$Url, [string]$Destination, [string]$Expected) {
    & $curl --fail --silent --show-error --location --proto '=https' --proto-redir '=https' --tlsv1.2 --output $Destination $Url
    if ($LASTEXITCODE -ne 0) { throw "Download failed: $Url" }
    $actual = (Get-FileHash -LiteralPath $Destination -Algorithm SHA256).Hash
    if ($actual -ne $Expected) { throw "SHA256 mismatch: $Url" }
    Write-Output "SHA256 verified: $Url"
}
$names = @('CARGO_HOME','RUSTUP_HOME','RUSTUP_DIST_SERVER','RUSTUP_UPDATE_ROOT','RUSTUP_TOOLCHAIN','RUSTUP_AUTO_INSTALL')
$original = @{}
foreach ($name in $names) { $original[$name] = [Environment]::GetEnvironmentVariable($name, 'Process') }
$userPath = [Environment]::GetEnvironmentVariable('PATH','User')
$machinePath = [Environment]::GetEnvironmentVariable('PATH','Machine')
try {
    $init = Join-Path $run 'rustup-init.exe'
    Download-Verified $initUrl $init $initHash
    Download-Verified $manifestUrl (Join-Path $run 'channel.toml') $manifestHash
    $env:CARGO_HOME = Join-Path $run 'cargo'
    $env:RUSTUP_HOME = Join-Path $run 'rustup'
    $env:RUSTUP_DIST_SERVER = 'https://static.rust-lang.org'
    $env:RUSTUP_UPDATE_ROOT = 'https://static.rust-lang.org/rustup'
    Remove-Item Env:RUSTUP_TOOLCHAIN -ErrorAction SilentlyContinue
    $env:RUSTUP_AUTO_INSTALL = '0'
    & $init -y --no-modify-path --default-host $hostTriple --default-toolchain none --profile minimal
    if ($LASTEXITCODE -ne 0) { throw 'Rustup bootstrap failed.' }
    $rustup = Join-Path $env:CARGO_HOME 'bin\rustup.exe'
    & $rustup set auto-self-update disable
    if ($LASTEXITCODE -ne 0) { throw 'Could not disable automatic Rustup updates.' }
    & $rustup toolchain install $toolchain --profile minimal --target $target
    if ($LASTEXITCODE -ne 0) { throw 'Rust toolchain installation failed.' }
    & $rustup default $toolchain
    if ($LASTEXITCODE -ne 0) { throw 'Could not set isolated default toolchain.' }
    $rustc = Join-Path $env:CARGO_HOME 'bin\rustc.exe'
    $version = & $rustc "+$toolchain" --version
    if ($LASTEXITCODE -ne 0 -or $version -notmatch '^rustc 1\.99\.1 ') { throw 'Unexpected Rust compiler version.' }
    $module = Join-Path $run 'hello_rust.wasm'
    & $rustc "+$toolchain" --target $target (Join-Path $root 'hello_rust.rs') -o $module
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $module -PathType Leaf)) { throw 'WASI smoke compilation failed.' }
    $bytes = [IO.File]::ReadAllBytes($module)
    if ($bytes.Length -lt 8 -or [BitConverter]::ToString($bytes,0,8) -ne '00-61-73-6D-01-00-00-00') { throw 'Unexpected WASM header.' }
    if ($userPath -cne [Environment]::GetEnvironmentVariable('PATH','User') -or $machinePath -cne [Environment]::GetEnvironmentVariable('PATH','Machine')) { throw 'Persistent PATH changed unexpectedly.' }
    [ordered]@{ status='PASS'; run=$run; rustup=$rustupVersion; rust=$rustVersion; host=$hostTriple; target=$target; bootstrapSha256=$initHash; manifestSha256=$manifestHash; smoke='compiled WASM; runtime not tested by installer' } | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $run 'result.json') -Encoding UTF8
    Write-Output "PASS: $version; built $module"
} finally {
    foreach ($name in $names) { [Environment]::SetEnvironmentVariable($name,$original[$name],'Process') }
}
