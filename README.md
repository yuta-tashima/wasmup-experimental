# WASMUP v1.0.0-rc.2

WASMUP compiles C, C++, Rust, TinyGo, Zig and AssemblyScript to WebAssembly
for WASI Preview 1 and runs the result with Wasmtime. The
[release candidate notes](RELEASE-NOTES.md) describe the changes from v0.9
Experimental, the tested platform matrix and the remaining verification.

## Experimental Java preview

Java source and local-JAR project builds are available as an opt-in experiment using a separate [Java WASM Compiler checkout](https://github.com/yuta-tashima/java-wasm-compiler-experimental), JDK 21 and Binaryen. Generated commands run on the existing WASI runtime without a JVM or JavaScript host. Standard-library coverage is incomplete; Windows x64 only has been tested. See [Java preview](JAVA-EXPERIMENTAL.md). 

## Quick start

Use a trusted source checkout, a standard-user shell and native Node.js 22
or 24. Run these commands from the source directory. The CLI uses Node's
built-in modules and requires no npm dependencies.

```sh
node setup.mjs --check
node setup.mjs --install-c-cpp
node setup.mjs doctor
node setup.mjs run hello.c
node setup.mjs run hello_cpp.cpp
```

`--check` runs read-only prerequisite probes. `--install-c-cpp` opts into
downloading pinned WASI SDK 34 and Wasmtime 50.0.1 and saves a checkout-local
selection after both Hello examples pass. Subsequent commands work across
shells without activation. For step-by-step instructions, receipt reuse and
existing-module runs, see [Easy Setup](EASY-SETUP.md).

### Windows x64

C/C++ Easy Setup needs native Node.js, Windows PowerShell 5.1, inbox
`curl.exe` and `tar.exe`, and a policy that permits the installer script.
For standalone C/C++ installation, offline archive reuse and the optional
saved selection, see the [C/C++ installer guide](C-HELLO.md).

```powershell
powershell.exe -NoProfile -File .\install.ps1 -Plan
powershell.exe -NoProfile -File .\install.ps1 -Install
```

### Linux and macOS

Use native Python 3.12+ with TLS, gzip, lzma, zlib and hashlib in a
user-owned checkout with protected parent directories. Use native
Node.js and Python on Apple Silicon. The standalone installers offer
`--plan`, `--install` and verified `--archive-directory` reuse. See the
[prerequisites and platform notes](EASY-SETUP.md#prerequisites).

### Optional languages

Start with a ready C/C++ selection. Use an existing trusted installer
run or its `result.json` with the desired command.

```sh
node setup.mjs --with rust "/path/to/rust-run/result.json" run hello.rs
```

Use the [optional-language guide](EASY-SETUP.md#optional-languages) for
Rust, TinyGo, Zig and AssemblyScript, including direct installer links and
the explicit `--install-language` commands.

### Unified full and core setup

```sh
node setup.mjs --plan
node setup.mjs --install
```

Full setup uses pinned C/C++, Rust and TinyGo installers. Use
`--plan-core` and `--install-core` for C/C++ and Rust, including the native
Windows ARM64 core path. Follow the printed activation command in each
shell where you want the short `wasmup` command. Use
`node setup.mjs --select <c-run> <rust-run> [tinygo-run]` to reuse existing
trusted runs. [Rust setup](RUST-SETUP.md) · [TinyGo setup](TINYGO-SETUP.md)

## Runtime API

Import `runWasiModule` from `./runtime.mjs` in a Node ESM caller and
provide the absolute path to a trusted Wasmtime executable. The API runs
an existing WASI command and supports literal guest arguments, captured or
inherited I/O, an optional module SHA-256 pin and execution controls.
[API reference and examples](RUNTIME-API.md)

## Project builds

Use the [project build guide](PROJECT-BUILDS.md) for C/C++ manifests,
CMake/Ninja, Cargo, TinyGo modules, Zig, AssemblyScript and linked
polyglot projects. The legacy `node cli.mjs` entry point accepts explicit
toolchain selectors as before.

## Verification and development

Run `node --test` from a fresh source directory. Some integration tests
require already installed commands or explicit local receipts and report
skips when those inputs are absent.

## Tested scope

The candidate's
[platform and verification notes](RELEASE-NOTES.md#platforms-and-verification)
cover the native Windows x64 results and the open platform checks.

## Licensing

The source distribution includes the MIT license and third-party notices.
Toolchains and their archives are fetched directly from upstream when
requested. Receipts contain local paths and stay with the installed tools.
[Upstream notices](THIRD-PARTY-NOTICES.md) · [License review](LICENSE-REVIEW.md)
