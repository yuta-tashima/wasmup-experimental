# WASMUP v1.0.0-rc.6

WASMUP compiles C, C++, Rust, TinyGo, Zig, AssemblyScript and experimental COBOL to WebAssembly
for WASI Preview 1 and runs the result with Wasmtime. Experimental Python uses WASI Preview 2. The
[release candidate notes](RELEASE-NOTES.md) describe the changes from v0.9
Experimental, the tested platform matrix and the remaining verification.

## Current status

Source-only prerelease supporting eight languages, including experimental Python and COBOL. Language availability varies by native host.

The experimental Java preview introduced in rc.2 has been withdrawn. The current source builds on the six-language rc.1 baseline, retains experimental Python support from rc.3, and adds opt-in experimental COBOL. rc.5 extends the native COBOL setup to Linux and macOS. rc.6 adds the opt-in upstream standard Go backend alongside TinyGo; Go remains one language with two compiler choices. Historical commits and tags are retained; rc.2 is not recommended for use. The [polyglot example](examples/project-polyglot/) is included in this repository.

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

### Select languages before installation

Use an interactive terminal to choose only the languages you need, or preview and execute an explicit selection:

```sh
node setup.mjs --choose-languages
node setup.mjs --plan-languages c cpp rust
node setup.mjs --install-languages c cpp rust
```

C/C++ share one installation step. COBOL is never selected automatically. AssemblyScript requires an absolute npm-cli.js path via --npm-cli. Existing setup commands remain available.

### Standard Go (opt-in WASI Preview 1)

Standard Go 1.27.4 is an additional compiler backend, not a ninth language.
TinyGo remains the default for .go and go.mod. Install standard Go alone or
select it in the optional-language menu:

```sh
node setup.mjs --install-language go
node setup.mjs --with go "<retained-go-run>/result.json" run hello_go.go
```

The [six-host Go CI](https://github.com/yuta-tashima/wasmup-experimental/actions/runs/50595071966)
passed native Windows x64/ARM64, Linux x64/ARM64 and macOS x64/ARM64
compiler/runtime tests. POSIX CI exercised the ordinary-user installer and
Easy Setup; Windows hosted runners exercised verified official SDK extraction
and explicit CLI only. Windows x64 ordinary-user setup separately passed
locally. Native Windows ARM64 ordinary-user installation is not yet qualified.
The backend supports standard-library/local-module builds without external
module downloads or cgo. See [Standard Go setup and limits](GO-SETUP.md).

### Experimental COBOL (WASI Preview 1)

COBOL is supported experimentally on native Windows x64, Linux x64/ARM64 and macOS x64/ARM64.

**Windows ARM64: COBOL is not supported in this release.** This restriction is specific to COBOL and does not change the existing support status of the other languages. WSL is not counted as native Windows support.

First-time installation builds upstream GnuCOBOL and its WASI runtime libraries locally; elapsed time varies considerably by host. All five enabled native hosts passed the [COBOL integration tests](https://github.com/yuta-tashima/wasmup-experimental/actions/runs/50573343141). See the [platform evidence and installation times](COBOL-SETUP.md#platforms-and-verification) and prepare the OS-specific prerequisites first.

```sh
node setup.mjs --install-language cobol
node setup.mjs --with cobol "<selection-common.json>" run research/cobol/hello.cob
```

Use the exact saved receipt printed by setup. Compatibility is experimental, not full COBOL support. See [COBOL setup, scope and redistribution constraints](COBOL-SETUP.md).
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

## Experimental Python (WASI Preview 2)

Python uses upstream componentize-py 0.26.0 and Wasmtime 50.0.1, not a standalone native Python compiler. Install native Python 3.11+ and make Wasmtime available on PATH (or use the existing trusted WASMUP toolchain).

```sh
node setup.mjs --install-language python
node setup.mjs --with python "path/to/receipt.json" doctor
node setup.mjs --with python "path/to/receipt.json" run main.py
```

Use the receipt path printed by setup. Four hosts use pinned upstream archives (Windows x64, Linux x64/ARM64, macOS ARM64); Intel macOS uses a pinned wheel in a dedicated venv. Windows ARM64 currently requires a native Rust/MSVC source build of the upstream compiler. No WASMUP-built compiler binary is distributed.

For projects, use a pyproject.toml with [project] name and [tool.wasmup] entry pointing to a relative .py file. Run with the same receipt and run-project pyproject.toml. Install dependencies beforehand in an activated venv; automatic dependency installation is not supported. Dynamic imports and some native extensions (bz2, lzma, ssl, ctypes) are limited or unavailable. Build only trusted source: module initialization can run during component creation. Guest directory access requires an explicit --dir mapping.

The final Python native integration matrix passed on all six hosts (GitHub Actions run 50023723787). Full CPython compatibility is not claimed.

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

See [release notes](RELEASE-NOTES.md) and the [COBOL platform evidence](COBOL-SETUP.md#platforms-and-verification). Qualification differs by language, platform and release; a successful COBOL or Python matrix is not an all-language matrix.

## Licensing

The source distribution includes the MIT license and third-party notices.
Toolchains and their archives are fetched directly from upstream when
requested. Receipts stay with installed tools; new Python receipts store relative toolchain paths.
[Upstream notices](THIRD-PARTY-NOTICES.md) · [License review](LICENSE-REVIEW.md)
