# Toolchain pins and provenance

## Windows x64 pins

Linux x64 pins are recorded separately below; the Windows manifest remains unchanged.

Checked 2026-11-05 directly on the upstream GitHub release asset pages.
The machine-readable record is [scripts/official-pins.json](scripts/official-pins.json).
These are published asset digests, independently obtained from upstream metadata,
not hashes inferred from archives on this PC. Trust rests on the upstream repository
and GitHub HTTPS metadata. Signatures and release attestations were not verified;
at the time of recording the pins, no release binaries were downloaded or inspected.
Subsequent installers and hosted CI verified downloaded bytes; see
[README.md](README.md).

| Exact asset | Published SHA256 | Source |
| --- | --- | --- |
| `wasi-sdk-34.0-x86_64-windows.tar.gz` | `cccb5c323a9b34f0349a9b09e8804a0a7632c68c3310f4b5f437ed57d7e71d8f` | [WebAssembly/wasi-sdk release assets](https://github.com/WebAssembly/wasi-sdk/releases/expanded_assets/wasi-sdk-34) |
| `wasmtime-v50.0.1-x86_64-windows.zip` | `c3646ee2de8cfcefe532e75852e1fd2728d78c3fcc43251794803a698d1c30ca` | [bytecodealliance/wasmtime release assets](https://github.com/bytecodealliance/wasmtime/releases/expanded_assets/v50.0.1) |

Do not apply these values to ARM64, MinGW, C API, MSI, source archives or other
versions. An upstream replacement must fail comparison against these recorded pins;
review provenance explicitly before changing a pin. The offline tests check exact
asset/pin associations and plan output, not the live upstream metadata.

## What works

`scripts/sandbox-bootstrap.ps1 -Plan` reads the local manifest and reports these
pins alongside the exact asset URLs. It fails if an asset has no unique matching
pin or its SHA256 has invalid syntax. It does not verify any local archive.
The existing explicit verifier can compare a separately acquired archive:

```powershell
powershell.exe -NoProfile -File .\scripts\sandbox-bootstrap.ps1 -VerifyArchive -ArchivePath '.\wasmtime-v50.0.1-x86_64-windows.zip' -ExpectedSha256 c3646ee2de8cfcefe532e75852e1fd2728d78c3fcc43251794803a698d1c30ca
```

The verifier only hashes: even a PASS does not validate archive metadata or a
destination and never authorizes extraction. The separate `install.ps1 -Install`
workflow now verifies, preflights, extracts and executes both Hello programs.

## Installer versus older preflight helpers

Use the root installers described in [README.md](README.md). The older JavaScript
metadata validator has narrow format and memory limits and does not support the
official SDK archives. ZIP preflight does not inflate or CRC-check payloads.
`scripts/sandbox-bootstrap.ps1` remains a read-only plan/hash helper; its plan's
"not implemented" message describes that helper, not the root installer.
The unsafe legacy root `bootstrap.ps1` has been retired and fails before any writes.
Current native installer safety boundaries and consumer-machine gaps are documented
in [README.md](README.md).

## Linux x64 C trial pins

Checked 2026-11-07 from the official release asset pages over HTTPS. Machine-readable
record: [scripts/official-pins-linux-x64.json](scripts/official-pins-linux-x64.json).

| Exact asset | Published SHA256 | Source |
| --- | --- | --- |
| `wasi-sdk-34.0-x86_64-linux.tar.gz` | `b761e3a0721dbae9c09a0059e5fdb2bf917d1b4a8a7b430fb3b5aafb0984b2c4` | [WebAssembly/wasi-sdk assets](https://github.com/WebAssembly/wasi-sdk/releases/expanded_assets/wasi-sdk-34) |
| `wasmtime-v50.0.1-x86_64-linux.tar.xz` | `685466455dd42a14774a86c36c8f2e45cbb9bd6d92a850139315df60a75498a5` | [bytecodealliance/wasmtime assets](https://github.com/bytecodealliance/wasmtime/releases/expanded_assets/v50.0.1) |

These are upstream published digests, not invented or inferred pins. Downloads
subsequently matched both values and passed Linux installer metadata preflight on
Windows. The initial Windows archive inspection did not execute Linux binaries; later
hosted Linux CI did. No signatures or attestations were verified. Use only these
exact GNU/Linux x86_64 CLI packages; not musl, ARM64, C API, deb or macOS variants. [README.md](README.md#tested-scope) records the limited evidence and
remaining Linux host-qualification gaps.

## macOS Apple Silicon arm64 C/C++ pins

Checked 2026-11-09 directly from the official HTTPS release asset pages.
Machine-readable record: [scripts/official-pins-macos-arm64.json](scripts/official-pins-macos-arm64.json).

| Exact asset | Published SHA256 | Source |
| --- | --- | --- |
| `wasi-sdk-34.0-arm64-macos.tar.gz` | `9c59398106b417f8f14913380fdf0097a8cc0ff4af9eb3ce0065a859e88d49e9` | [WebAssembly/wasi-sdk assets](https://github.com/WebAssembly/wasi-sdk/releases/expanded_assets/wasi-sdk-34) |
| `wasmtime-v50.0.1-aarch64-macos.tar.xz` | `960e5216c7ebd7e9b45e6561d15821b8b801b7d54aee28c7b91921aeb30c65c8` | [bytecodealliance/wasmtime assets](https://github.com/bytecodealliance/wasmtime/releases/expanded_assets/v50.0.1) |

These are GitHub-published upstream asset digests, not locally inferred pins.
No signatures or attestations were verified. They apply only to these exact arm64
macOS CLI archives; Intel, Linux, C API and other variants are excluded.
The installer compares downloaded bytes to these pins before inspecting/extracting.
See [README.md](README.md#tested-scope) for actual execution evidence.

## v0.4.0 additional native hosts

The following separately pinned manifests record official SHA256 values for
the matching native host downloads:

- [Linux ARM64](scripts/official-pins-linux-arm64.json)
- [Intel macOS x64](scripts/official-pins-macos-x64.json)
- [Windows ARM64](scripts/official-pins-windows-arm64.json)
- [TinyGo, Go, Binaryen](scripts/official-pins-tinygo.json)
- [Initial expansion inventory](scripts/architecture-expansion-pins.json)

The installers retain their exact version and archive checks. Rustup bootstrap
pins are in the Rust installers. Windows ARM64 uses the MSVC host distribution;
TinyGo remains unavailable natively there. No signatures are verified.

## Lua 5.5.1 source pin

Official [Lua download page](https://www.lua.org/download.html), checked 2026-12-20. The [source manifest](scripts/official-pins-lua.json) records the official archive SHA-256 and exact hashes of 59 unmodified extracted C/header files. No signatures were independently verified.
