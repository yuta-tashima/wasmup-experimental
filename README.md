# WASMUP v1.0.0-rc.9

WASMUP compiles C, C++, Rust, Go (TinyGo or standard Go), Zig, AssemblyScript,
experimental COBOL and experimental Fortran to WebAssembly for WASI Preview 1
and runs the result with Wasmtime. Experimental Lua embeds the upstream interpreter and a Lua text source as a WASI Preview 1 command. Experimental Python, JavaScript and TypeScript
use WASI Preview 2 components. The
[release candidate notes](RELEASE-NOTES.md) describe the changes from v0.9
Experimental, the tested platform matrix and the remaining verification.

## Current status

Source-only prerelease supporting twelve distinct languages and thirteen language/toolchain selections (counting TinyGo and standard Go separately). Python, COBOL, Fortran, JavaScript, TypeScript and Lua are experimental. Availability varies by native host; this is not an all-language qualification on every platform.

The experimental Java preview introduced in rc.2 has been withdrawn. The current source builds on the six-language rc.1 baseline, retains experimental Python support from rc.3, and adds opt-in experimental COBOL. rc.5 extends the native COBOL setup to Linux and macOS. rc.6 adds the opt-in upstream standard Go backend alongside TinyGo; Go remains one language with two compiler choices. rc.7 adds opt-in experimental Fortran on five native hosts. rc.8 adds opt-in experimental JavaScript and TypeScript on six native hosts, sharing the Jco installation. rc.9 adds opt-in experimental Lua 5.5.1. Historical commits and tags are retained; rc.2 is not recommended for use. The [polyglot example](examples/project-polyglot/) is included in this repository.

## Quick start

Use a trusted source checkout, a standard-user shell and native Node.js 22
or 24. Run these commands from the source directory. The base CLI uses Node's
built-in modules and requires no npm dependencies. Optional AssemblyScript
and Jco use separately installed, pinned npm packages.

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
Rust, TinyGo, standard Go, Zig, AssemblyScript, experimental Fortran,
JavaScript, TypeScript and Lua, including direct installer links and
the explicit `--install-language` commands.

### Select languages before installation

Use an interactive terminal to choose only the languages you need, or preview and execute an explicit selection:

```sh
node setup.mjs --choose-languages
node setup.mjs --plan-languages c cpp rust
node setup.mjs --install-languages c cpp rust
```

C/C++ share one installation step; JavaScript/TypeScript share a separate Jco installation step. COBOL, Fortran, Jco and Lua are never selected automatically. AssemblyScript, JavaScript and TypeScript require an absolute npm-cli.js path via --npm-cli. Existing setup commands remain available.

### Standard Go (opt-in WASI Preview 1)

Standard Go 1.27.4 is an additional compiler backend, not an additional distinct language.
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

### Experimental Fortran (WASI Preview 1)

LFortran 0.71.0 emits WebAssembly text (WAT), assembled by Binaryen 133
and executed by the selected Wasmtime. The pinned installer is independent
of TinyGo and installs into the checkout-local sandbox.

**Supported for this experimental scope:** Windows x64, Linux x64/ARM64
(Ubuntu 24.04 tested), macOS x64/ARM64 (macOS 15 tested).
**Windows ARM64: not supported** because the pinned upstream native
LFortran package is unavailable. WSL or emulation is not native qualification.

```sh
node setup.mjs --install-language fortran
node setup.mjs --with fortran "<retained-fortran-run>/result.json" run research/fortran/hello.f90
```

Only simple single-file lowercase .f/.f90 sources are qualified, including
Hello, numerical arrays, floating-point operations, simple fixed form and
STOP exit status. Legacy labeled DO, guest stdin/arguments, file access,
multi-file projects and general Fortran compatibility are not supported.
See [Fortran setup, measurements and limitations](FORTRAN-SETUP.md) and
[the four-host POSIX qualification](https://github.com/yuta-tashima/wasmup-experimental/actions/runs/50615015389).

### Experimental JavaScript and TypeScript (WASI Preview 2)

Install the common runtime first, then opt in to the official Jco toolchain
(1.44.0). Both languages share one pinned installer and WIT command world;
TypeScript is distinct from AssemblyScript. The installer downloads the WIT
definitions without installing Python or a new custom compiler.

~~~sh
node setup.mjs --install-languages javascript typescript --npm-cli "/absolute/path/to/npm-cli.js"
node setup.mjs --with javascript "<retained-jco-run>/result.json" run research/javascript/console-cli.js
node setup.mjs --with typescript "<retained-jco-run>/result.json" run research/javascript/console-cli.ts
~~~

The [six-host CI](https://github.com/yuta-tashima/wasmup-experimental/actions/runs/50621958047)
passed native Jco CLI/runtime tests on Windows x64/ARM64, Linux x64/ARM64 and
macOS x64/ARM64: 259 passed, 0 failed, 5 intentional skips. On Windows ARM64,
use QuickJS and the direct WASI examples below instead of console examples:

~~~sh
node setup.mjs --with javascript "<retained-jco-run>/result.json" run research/javascript/hello-wasi.js
node setup.mjs --with typescript "<retained-jco-run>/result.json" run research/javascript/hello-wasi.ts
~~~

StarlingMonkey is the default on the other five hosts. QuickJS supports
explicit WASI imports, not ordinary console.log in the tested path.
Windows hosted runners used explicit CLI, not ordinary-user Easy Setup;
Windows x64 Easy Setup passed locally, while native Windows ARM64 Easy
Setup remains unqualified. POSIX CI tested Easy Setup for both languages.
This is not full Node.js, browser JavaScript or TypeScript project
compatibility. Type annotations are transpiled but not type-checked.
See [Jco setup, test scope and limitations](JAVASCRIPT-SETUP.md).

### Experimental Lua (WASI Preview 1)

Lua 5.5.1 packages an upstream Lua interpreter with a single Lua text source
using the common WASI SDK. It is not an independent Lua compiler.
Install only when selected:

~~~sh
node setup.mjs --install-language lua
node setup.mjs --with lua "<retained-lua-run>/result.json" run research/lua/hello.lua
~~~

The [six-host Lua CI](https://github.com/yuta-tashima/wasmup-experimental/actions/runs/50627140824) passed 236 tests with zero failures and four intentional Windows hosted-runner skips. Ordinary-user Easy Setup is not qualified on Windows ARM64.

Lua supports command arguments, standard I/O, exit status, protected errors
and explicitly mapped file access within the tested scope. Shell execution,
temporary files, native C modules and multi-file project packaging are not
supported. See [Lua setup](LUA-SETUP.md) for prerequisites and evidence.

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
requested. Receipts stay with installed tools; new Python and Jco receipts store relative toolchain paths.
[Upstream notices](THIRD-PARTY-NOTICES.md) · [License review](LICENSE-REVIEW.md)
