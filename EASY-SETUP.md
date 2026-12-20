# Easy Setup

Easy Setup installs WASI SDK 34 and
Wasmtime 50.0.1 for C, C++ and WASI Preview 1 modules. Use a standard-user shell
and native Node.js in a trusted, writable checkout. The workflow runs directly
with Node and uses a selection stored in the checkout across shell sessions.

## Prerequisites

| Host | Install prerequisites |
| --- | --- |
| Windows x64 or ARM64 | Matching native Node.js and inbox Windows PowerShell 5.1, `curl.exe` and `tar.exe`. The current PowerShell policy must allow the checkout's installer scripts. |
| GNU/Linux x64 or ARM64 | Native Node.js and `python3` 3.12 or later on `PATH` with `ssl`, `gzip`, `lzma`, `zlib` and `hashlib`. The pinned tools require a compatible GNU/Linux loader and runtime libraries. Linux x64 qualification observed glibc, `libstdc++`, `libgcc_s` and `libtinfo`. Use a filesystem that can execute the installed tools. |
| macOS Intel or Apple Silicon | Native Node.js and `python3` 3.12 or later with the same Python modules. On Apple Silicon, use a native shell outside Rosetta. |

Allow several GiB for retained archives, tools and builds. Installation needs
HTTPS access to GitHub release assets and their redirects, with normal certificate
verification. Keep checkout and receipt paths free of redirection. On POSIX, the
paths must have ordinary ancestors without group/world write access, and any
existing checkout `.sandbox` must be owned by you with mode `0700`.

## Install and use

Run these commands in the checkout.

```sh
node setup.mjs --check
node setup.mjs --install-c-cpp
node setup.mjs doctor
node setup.mjs run hello.c
node setup.mjs run hello_cpp.cpp
```

`--check` reports local prerequisites, pinned downloads, destinations and disk
space where available. It only runs local probes and the host installer's read-only
plan. HTTPS, archive validation, native loading and both Hello checks happen
during the explicitly requested install. Windows Easy Setup uses the inbox tools
and requires no Python. After selecting C/C++, POSIX commands use Node and the
installed tools without needing Python.

Use the same commands in each new shell. From a different directory, pass an
absolute path to `setup.mjs` and to your input, or use an input path relative to
that shell's current directory. You can invoke Node by its absolute path. Quote
paths that contain spaces.

```sh
node setup.mjs build hello_cpp.cpp
node setup.mjs run '/path/to/built/hello_cpp.wasm'
node setup.mjs build-project examples/project-c/wasmup.json
node setup.mjs run-project examples/project-cpp/wasmup.json
```

The short `doctor` command probes the selected Clang, Clang++, Wasm linker and Wasmtime and reports
the other language toolchains as unselected. An unavailable required tool results
in a nonzero status. Builds print and retain a new artifact path in the selected
run's workspace each time. Compiler and Wasm guest exit codes pass through to the
calling shell. Checkout-local use works without activation or persistent changes
to `PATH` or shell profiles.

## Repeat or recover

Each successful install or explicit selection saves a fresh
`.sandbox/easy-c-cpp-<id>/selection.json` and a ready marker. With one ready
selection, `--install-c-cpp` checks it and prints its commands again. With several,
choose the exact selection file shown in setup's output.

```sh
node setup.mjs --selection-file '/path/to/checkout/.sandbox/easy-c-cpp-<id>/selection.json' doctor
```

Use `--selection-file` before the command. A failed install reports the stage and
retained paths. You can retry `--install-c-cpp` or explicitly reuse a trusted run
that has a PASS receipt for both Hello examples.

```sh
node setup.mjs --select-c-cpp '/path/to/installer-run/result.json'
```

You can also pass the containing run directory. This validates the receipt and
runs selected CLI smoke before publishing the new selection. Existing runs,
selections and artifacts are retained. Keep the checkout, selections and runs at
their original paths. If a corrupt selection and a newly recovered one both appear,
pass the new selection file explicitly. Run one installer at a time.

Full and core installation, the optional `wasmup` shell function, and standalone
offline archive installation are documented in the [README](README.md)
and [C/C++ installer guide](C-HELLO.md).

## Optional languages

Use a ready C/C++ selection from the steps above. Pass one explicitly chosen
optional run directory or its `result.json` per command. Replace the example
paths with trusted retained runs for this native host.

```sh
node setup.mjs --with rust "/path/to/rust-run/result.json" run hello.rs
node setup.mjs --with tinygo "/path/to/tinygo-run" run hello_go.go
node setup.mjs --with go "/path/to/go-standard-run/result.json" run hello_go.go
node setup.mjs --with fortran "/path/to/fortran-run/result.json" run research/fortran/hello.f90
node setup.mjs --with zig "/path/to/zig-run" run hello.zig
node setup.mjs --with assemblyscript "/path/to/as-run" run hello_as.ts
```

Fortran supports only `doctor`, `build` and `run` for single source files.
JavaScript and TypeScript use the separate Jco receipt and support the same
three commands for WIT-defined source modules, not project commands.
For project-capable backends, the same prefix works with `build-project`
and `run-project`. Use the corresponding project manifest:

| Language | Project manifest |
| --- | --- |
| Rust | `Cargo.toml` |
| TinyGo | `go.mod` |
| Zig | `build.zig` |
| AssemblyScript | `wasmup-as.json` |

For several ready C/C++ selections, put `--selection-file <selection.json>`
before `--with`. The optional choice applies to that command alone and
uses the CLI's existing receipt and toolchain checks. Using an existing
receipt requires Node.js and the selected tools, and works offline with
the build adapters' existing project constraints. AssemblyScript requires
the exact native Node.js executable path and version recorded by its installer.
The commands above work without shell activation. For combined selections,
polyglot projects, and the existing session-local `wasmup` function, see
[project builds](PROJECT-BUILDS.md) and [unified full and core setup](README.md#unified-full-and-core-setup).

### Install one optional language

These commands explicitly permit the existing standalone installers to
download their pinned toolchains. Use a trusted writable checkout, a native
standard-user shell and sufficient free space. Run only the line for the
language you need.

```sh
node setup.mjs --install-language rust
node setup.mjs --install-language tinygo
node setup.mjs --install-language go
node setup.mjs --install-language fortran
node setup.mjs --install-language zig
node setup.mjs --install-language assemblyscript --npm-cli "/absolute/path/to/npm-cli.js"
node setup.mjs --install-languages javascript typescript --npm-cli "/absolute/path/to/npm-cli.js"
```

| Language | Prerequisites and platform limits |
| --- | --- |
| [Rust](RUST-SETUP.md) | On Windows, native inbox PowerShell 5.1, `curl.exe` on PATH and script execution permitted by current policy. On Linux/macOS, native `python3` (use 3.12+) with TLS support. HTTPS access to the Rust distribution server. |
| [TinyGo](TINYGO-SETUP.md) | Native Python 3.12, plus Node.js on PATH. Windows uses `py -3.12` and inbox System32 `curl.exe` with Schannel. Linux/macOS use `python3`. HTTPS access to the pinned GitHub and Go assets. Native TinyGo is unavailable on Windows ARM64. |
| [Zig](ZIG-SETUP.md) | Native Python 3.12 and Node.js on PATH. Windows uses `py -3.12`, Linux/macOS use `python3`. HTTPS access to `ziglang.org`. Windows ARM64 remains unqualified. |
| [AssemblyScript](AS-SETUP.md) | Native Python 3.12 (`py -3.12` on Windows or `python3` on Linux/macOS), native Node.js >=20, and trusted existing npm >=10. Supply the absolute path to its real `npm-cli.js`. The installer uses the Node executable running setup and needs HTTPS access to the npm registry. Windows x64 has standalone installer evidence. Other native hosts remain unqualified. |

When the installer reports PASS, take its printed **Retained run** path and
pass it to `--with`. Keep the run in place. Install and selection are separate
operations. For plans and direct installer commands, use the language guides
above. Offline C/C++ archive installation remains available in the
[C/C++ installer guide](C-HELLO.md).

## Verification scope

The Easy Setup fixtures cover preflight, selection validation, recovery and CLI
exit status. `easy-setup.test.mjs` also has a native integration test using an
existing pinned run. Set `WASMUP_EASY_SETUP_TEST_RECEIPT` to a trusted C/C++ PASS
receipt or run directory with a writable workspace, then run
`node --test easy-setup.test.mjs` in a standard-user shell. The test uses fresh
shells and creates new builds while checking that the receipt and original Hello
modules are preserved.

See the [candidate platform matrix](RELEASE-NOTES.md#platforms-and-verification)
for the earlier Easy Setup evidence and the remaining native verification for
this candidate, including standard-user use of the optional-language commands.

## Select only the languages you need

Run node setup.mjs --choose-languages in an interactive terminal. A confirmation is required before installation. Use node setup.mjs --plan-languages c cpp rust to preview the steps without installing, or node setup.mjs --install-languages c cpp rust to execute the plan. C and C++ share one step; no COBOL installation is triggered unless explicitly selected. AssemblyScript, JavaScript and TypeScript require --npm-cli followed by an absolute npm-cli.js path. Selecting both JavaScript and TypeScript installs Jco once.

COBOL is experimental. rc.5 supports native Windows x64, Linux x64/ARM64 and macOS x64/ARM64 experimentally. It is not enabled on Windows ARM64. It locally builds upstream source, reusing a verified common WASI SDK/Wasmtime installation when available. Time depends on the host and excludes prerequisite preparation. On Linux/macOS, install the native COBOL build prerequisites before selecting it. See [COBOL setup](COBOL-SETUP.md) for platform-specific steps, measured times, current qualification and limitations. Older full/core/optional commands are retained.

### Optional standard Go

The explicit `go` language selection installs standard Go independently of TinyGo. `.go` retains the TinyGo default. See [Standard Go setup](GO-SETUP.md) for the six-host CLI qualification, the Windows ARM64 installer limitation and offline source restrictions.


### Optional experimental Fortran

Select `fortran` explicitly. Requires native Python 3.12 and Node.js,
HTTPS access to pinned upstream micromamba, conda-forge and Binaryen assets,
and a separately selected common WASI SDK/Wasmtime runtime for execution.
Windows x64 and Linux/macOS x64/ARM64 were qualified for the narrow
single-file adapter; Windows ARM64 is excluded. See [Fortran setup](FORTRAN-SETUP.md).

### Optional experimental JavaScript and TypeScript

With a ready common runtime selection, install one or both with
`--install-languages javascript typescript --npm-cli <absolute-npm-cli.js>`.
The shared installer uses the already installed native Node.js and npm,
HTTPS access to npm and crates.io, and native curl and tar. No Python compiler
is needed for Jco. Use the printed retained run or result.json:

~~~sh
node setup.mjs --with javascript "<retained-jco-run>" run research/javascript/console-cli.js
node setup.mjs --with typescript "<retained-jco-run>" run research/javascript/console-cli.ts
~~~

Windows ARM64 uses QuickJS by default; replace the console examples with
research/javascript/hello-wasi.js and hello-wasi.ts. The native CLI tests
passed on six hosts, ordinary-user Easy Setup on four POSIX hosts and
locally on Windows x64; Windows ARM64 ordinary-user Easy Setup has not
been qualified. See [Jco setup](JAVASCRIPT-SETUP.md).

## Experimental Lua (opt-in)

See [Lua setup](LUA-SETUP.md). Use node setup.mjs --install-language lua; select a retained Lua source receipt using --with lua. A ready common C/C++ selection is required.
