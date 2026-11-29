# WASMUP v0.3.0 — Experimental

Compile single-file C, C++, Rust and Go (via TinyGo) to WebAssembly/WASI Preview 1 and run
the result with Wasmtime. This source-only snapshot is MIT licensed.

## Quick start

Use a trusted, ordinary user-owned checkout with native Node.js and the host
prerequisites below. Do not run as administrator/root. Several GiB of disk
space and HTTPS access to GitHub, static.rust-lang.org and go.dev (including HTTPS redirects) are needed.

```sh
node setup.mjs --plan
node setup.mjs --install
```

Plan does not install anything. Install downloads the pinned WASI SDK 34,
Wasmtime 50.0.1, Rustup 1.29.2 and Rust 1.99.1 with wasm32-wasip1, TinyGo 0.44.0, Go 1.27.4 and Binaryen 133.
It verifies the recorded hashes and runs C/C++/Rust/Go examples before creating
a new selection and printing the activation command. Copy that exact command
into the current PowerShell (Windows) or sh-compatible shell (Linux/macOS):

```sh
wasmup doctor
wasmup run hello.c
wasmup run hello_cpp.cpp
wasmup run hello.rs
wasmup run hello_go.go
```

Use `wasmup build hello.rs` to compile only, and `wasmup run <actual-module-path>`
to execute a generated WASM module. The activation is per shell session; no
persistent PATH or profile edits. Existing commands and selections are never
replaced. Keep the checkout and the retained runs in place.

## Supported experimental hosts

| Host | Prerequisites |
| --- | --- |
| Windows x64 | Native Node.js, PowerShell 5.1+, inbox curl.exe and tar.exe, Python 3.12+ with py launcher |
| Linux x64 | Native Node.js, GNU/Linux, Python 3.12+ with TLS/gzip/lzma |
| macOS arm64 | Native arm64 Node.js and Python 3.12+ with TLS/gzip/lzma, not Rosetta |

Use a working CA store. On POSIX, all checkout ancestors must be ordinary
directories without group/world write permission; existing .sandbox must
be user-owned with mode 700. No npm install is required.

The underlying development implementation passed native Windows Server 2022,
Ubuntu 24.04 x64 and macOS 15 arm64 hosted CI, including unified install,
activation, all four languages and isolated TinyGo cache. Those checks do not certify consumer PCs or
this separately prepared snapshot's own hosted CI. Ubuntu 22.04 was tested
for the earlier C/C++ flow, not the unified Rust setup.

## Advanced and recovery

- Reuse explicitly selected successful runs from this checkout using
  `node setup.mjs --select <c-run> <rust-run> <tinygo-run>`. Do not install concurrently.
- Separate C/C++ installers: `install.ps1 -Install` (PowerShell),
  `python3 -B install-linux.py --install`, or
  `python3 -B install-macos.py --install`. See [Windows details](C-HELLO.md)
  and [official pins](OFFICIAL-PINS.md).
- Separate Rust installer: see [Rust setup](RUST-SETUP.md).
- TinyGo setup: see [TinyGo setup](TINYGO-SETUP.md). Use --install-core
  and --plan-core for the three-language setup; two-root selection still works.
- Stop on errors, inspect retained runs and never select a failed run.
  Do not disable TLS or checksum verification. Every attempt retains files.
- No automatic update, cleanup, relocation or uninstaller. Selected builds
  preserve previous outputs. The receipts are installation records, not
  signatures or ongoing integrity checks. Trust only unmodified runs.
- Without selection, development discovery uses local toolchains or PATH
  and may replace same-name output in dist. This is not the recommended setup.
- Cargo projects, Go modules, external dependencies, multi-file builds,
  Intel Macs, ARM Linux, ARM Windows, musl and WASI Preview 2/3 are not qualified.
  Native tools and inputs must be trusted; this is not a security sandbox.

## Tests

Run `node --test`. Integration tests skip when matching tools/hosts or explicit
test environment variables are absent. POSIX Rust offline tests can also be
run with `python3 -B test_install_rust_posix.py`. TinyGo archive tests:
`python3 -B test_install_tinygo.py` (Windows: py -3 -B). Hosted workflows are manual.
The package remains private in npm; no npm publication is configured.

## Licensing

WASMUP source is [MIT licensed](LICENSE). No toolchain binaries, archives,
caches or generated WASM modules are shipped. Preserve upstream notices;
see [attribution](THIRD-PARTY-NOTICES.md) and [distribution review](LICENSE-REVIEW.md).
Binary or linked-WASM distribution requires a separate license inventory.
