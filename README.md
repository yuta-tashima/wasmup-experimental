# WASMUP

**One workflow. Six languages. WebAssembly.**

Build and run C, C++, Rust, Go (via TinyGo), Zig and AssemblyScript programs with one command-line
workflow for WASI Preview 1. Spend less time assembling toolchains and more
time writing code. Now combine C, Rust and Go in one linked WASI application.

[v0.9.0 Experimental](https://github.com/yuta-tashima/wasmup-experimental/releases/tag/v0.9.0) · [MIT License](LICENSE) · Windows / Linux / macOS

From a trusted checkout with the prerequisites installed:

```sh
node setup.mjs --install-c-cpp
node setup.mjs doctor
node setup.mjs run hello.c
```

![WASMUP v0.9.0 Easy Setup: install, verify, run and reuse](docs/wasmup-demo.gif)

*Replay of actual Windows x64 commands from a fresh checkout, without Python
on PATH or shell activation. Output is excerpted, paths shortened and timing
compressed for readability.*

## Why WASMUP?

- **Easy Setup:** C/C++ in three commands, no activation needed.
- **One setup workflow** for C, C++, Rust and Go; optional pinned Zig and AssemblyScript setup.
- **Verified downloads:** pinned versions and recorded SHA-256 or SHA-512 integrity hashes.
- **One CLI:** build or run individual source files and small multi-file projects.
- **No permanent PATH or shell profile changes:** basic setup works without activation; full setup activates only for your session.
- **Keep your previous builds:** selected builds retain their artifacts.

Start with a Hello World example, or try a small project. Go requires TinyGo
and is not supported on native Windows ARM64. Cargo and Go module support
is currently limited to projects without external dependencies.

[Quick start](#quick-start) · [Project builds](#project-builds) · [Polyglot projects](#polyglot-projects-new-in-v080) · [Zig setup](#zig-new-in-v060) · [AssemblyScript setup](#assemblyscript-new-in-v070) · [Supported hosts](#supported-experimental-hosts) · [Limitations](#advanced-and-recovery)

## Quick start

### C/C++ Easy Setup (new in v0.9.0)

Use native Node.js 22+ and a trusted, writable checkout as a standard user.
Windows requires inbox PowerShell 5.1, curl.exe and tar.exe; no Python is
needed for C/C++ Easy Setup. Linux and macOS require native Python 3.12+
with ssl, gzip, lzma, zlib and hashlib. See [Easy Setup](EASY-SETUP.md)
for complete prerequisites, offline checks and recovery.

```sh
git clone https://github.com/yuta-tashima/wasmup-experimental.git
cd wasmup-experimental
node setup.mjs --install-c-cpp
node setup.mjs doctor
node setup.mjs run hello.c
```

Optional read-only readiness check: `node setup.mjs --check`.
Repeat the same commands in a new shell without activation. Running the
install command again reuses one valid ready selection; multiple selections
require an explicit choice. The installer retains existing files and verifies
pinned downloads before use. Windows x64 fresh-checkout testing completed
C/C++ setup in about 130 seconds (machine/network dependent); reinstall
reused the selection in under one second. Clean OS testing remains open. Native development qualification passed on
Windows x64, Linux x64/ARM64 and macOS Intel/Apple Silicon. Easy Setup on
Windows ARM64 is unqualified. The four POSIX CI hosts each passed 66 Node
and 30 Python tests with zero failures or skips. This separate public source
snapshot passed offline tests and a native Windows x64 Easy Setup install;
its own hosted native CI has not been run.

### Full C/C++/Rust/Go setup

Use a trusted, ordinary user-owned checkout with native Node.js and the host
prerequisites below. Do not run as administrator/root. Several GiB of disk
space and HTTPS access to GitHub, static.rust-lang.org and go.dev (including HTTPS redirects) are needed.

Clone the repository (or download the source from the release page):

```sh
git clone https://github.com/yuta-tashima/wasmup-experimental.git
cd wasmup-experimental
node setup.mjs --plan
node setup.mjs --install
```

On native Windows ARM64, use `node setup.mjs --install-core` instead.
TinyGo has no native ARM64 Windows release; Go is not supported there.
On Windows x64, full setup requires Python 3.12+ with py launcher and inbox
Schannel curl for verified TinyGo HTTPS downloads.

Plan does not install anything. Install downloads the pinned WASI SDK 34,
Wasmtime 50.0.1, Rustup 1.29.2 and Rust 1.99.1 with wasm32-wasip1, TinyGo 0.44.0, Go 1.27.4 and Binaryen 133.
It verifies the recorded hashes and runs C/C++/Rust/Go examples before creating
a new selection and printing the activation command. Copy that exact command
into the current PowerShell (Windows) or sh-compatible shell (Linux/macOS):

```sh
wasmup doctor
```

A healthy four-language installation should look like this (Windows x64 example
from successful CI, with checkout paths and unique run IDs shortened):

```text
clang: available (<checkout>\.sandbox\c-hello-<id>\tools\wasi-sdk\wasi-sdk-34.0-x86_64-windows\bin\clang.exe)
clang++: available (<checkout>\.sandbox\c-hello-<id>\tools\wasi-sdk\wasi-sdk-34.0-x86_64-windows\bin\clang++.exe)
rustc: available (<checkout>\.sandbox\rust-setup-<id>\rustup\toolchains\1.99.1-x86_64-pc-windows-gnu\bin\rustc.exe)
tinygo: available (<checkout>\.sandbox\tinygo-setup-<id>\tools\tinygo\tinygo\bin\tinygo.exe)
wasmtime: available (<checkout>\.sandbox\c-hello-<id>\tools\wasmtime\wasmtime-v50.0.1-x86_64-windows\wasmtime.exe)
rustc target wasm32-wasip1: available
```

The exact paths and architecture names will vary. Check that the selected
tools are reported as `available` and Rust's `wasm32-wasip1` target is
available. For a C Hello World, `clang` and `wasmtime` are the essential
checks. Windows ARM64 intentionally omits the `tinygo` line and uses
`aarch64-pc-windows-msvc` for Rust. With an optional core-only setup on
other hosts, TinyGo is not required (Windows x64 reports it as `missing`;
Linux/macOS omit the line). If an expected tool is missing, check that you
sourced the activation command from a successful setup before proceeding.

Now try your first C program:

```sh
wasmup run hello.c
```

Expected output (build path abbreviated):

```text
Built: <workspace>/hello.wasm
Hello from WASMUP
```

Try the other language examples:

```sh
wasmup run hello_cpp.cpp
wasmup run hello.rs
wasmup run hello_go.go  # skip for core-only setups, including Windows ARM64
```

Use `wasmup build hello.rs` to compile only, and `wasmup run <actual-module-path>`
to execute a generated WASM module. The activation is per shell session; no
persistent PATH or profile edits. Existing commands and selections are never
replaced. Keep the checkout and the retained runs in place.

## Project builds

For C/C++ Easy Setup, use `node setup.mjs run-project` with a C/C++ manifest;
see [Easy Setup](EASY-SETUP.md).

After activating a successful setup, try the included samples:

```sh
wasmup run-project examples/project-c/wasmup.json
wasmup run-project examples/project-cpp/wasmup.json
wasmup run-project examples/project-rust/Cargo.toml
wasmup run-project examples/project-go/go.mod
```

Skip Go for core-only installations. Replace run-project with build-project
to compile only. Cargo and Go support is initially restricted to standalone
packages with no external dependencies. Optional CMake/Ninja integration
uses explicit existing executable paths; the mixed C/C++ sample was qualified
on Ubuntu x64 only. See [project builds](PROJECT-BUILDS.md) for setup,
commands and trust limits.

## Polyglot projects (new in v0.8.0)

After normal C/C++/Rust/Go setup and activation, try the three-language
sample:

~~~sh
wasmup build-project examples/project-polyglot/wasmup-polyglot.json
wasmup run-project examples/project-polyglot/wasmup-polyglot.json
wasmup run-project examples/project-polyglot/wasmup-polyglot.json -- reject
~~~

The Go (TinyGo) command calls a C arithmetic function and a Rust validation
function, each compiled into its own core Wasm module. Expected output:
`accepted: 19 + 23 = 42` (exit 0), or
`rejected: 19 + -23 = -4` (exit 2).
The manifest specifies explicit scalar i32 interfaces, and the compiler
outputs are checked for matching signatures before Wasmtime preloads the
libraries. Build-only does not execute the guest. The current MVP supports
exactly one C library, one Rust library and one Go command, with one
export per library; no shared memory, strings or arbitrary dependency graph.
This is core Wasm module linking, not the Component Model or WIT.
See [the full project contract](PROJECT-BUILDS.md#polyglot-projects-v080-experimental)
and the standalone [WASMUP Polyglot Example](https://github.com/yuta-tashima/wasmup-polyglot-example).

Qualification: Windows x64 native tests passed 9/9 and the full development
regression passed 173 tests with 8 skips and zero failures. The four native
Linux/macOS CI hosts each passed 58 tests (232 total), including all 9
polyglot tests, with no failures or skips. Native Windows ARM64 cannot run
this TinyGo-based sample. The public source snapshot was independently
tested on Windows x64 but has not itself passed hosted native CI.

## Zig (new in v0.6.0)

After the normal setup and activation, optionally install pinned Zig 0.17.1.
Use a standard user session, not administrator/root. Native Windows ARM64
Zig is not yet qualified. Zig needs HTTPS access to ziglang.org.

Windows PowerShell:

```powershell
py -3.12 install-zig.py --install
$zigRun = '<actual Zig run directory printed by the installer>'
wasmup --zig-root $zigRun doctor
wasmup --zig-root $zigRun run hello.zig
wasmup --zig-root $zigRun run-project examples/project-zig/build.zig
```

Linux/macOS:

```sh
python3 -B install-zig.py --install
zigRun='<actual Zig run directory printed by the installer>'
wasmup --zig-root "$zigRun" run hello.zig
wasmup --zig-root "$zigRun" run-project examples/project-zig/build.zig
```

Expected greeting: `Hello from Zig WASMUP` or
`Hello from a WASMUP Zig project`. The installer verifies the archive's
size and SHA-256. Zig is opt-in; the default setup is unchanged.
Projects must be trusted, self-contained, and follow the
[Zig project contract](ZIG-SETUP.md#build-and-run-a-trusted-zig-project).
External Zig package dependencies and build.zig.zon are not supported.

## AssemblyScript (new in v0.7.0)

Optionally install AssemblyScript 0.28.21 after normal setup. Use native Node.js
20+ and npm 10+ with Python 3.12, a standard user account and HTTPS access to
registry.npmjs.org. Provide absolute paths to the real Node and npm-cli.js.
The installer pins all three npm packages and verifies SHA-512 integrity
through npm ci, with lifecycle scripts disabled.

Windows PowerShell (adjust these paths to your installation):

~~~powershell
$node = 'C:\Program Files\nodejs\node.exe'
$npmCli = 'C:\Program Files\nodejs\node_modules\npm\bin\npm-cli.js'
py -3.12 -I -B install-assemblyscript.py --install --node $node --npm-cli $npmCli
$asRun = '<actual AssemblyScript run directory printed by the installer>'
wasmup --as-root $asRun doctor
wasmup --as-root $asRun run hello_as.ts
wasmup --as-root $asRun run-project examples/project-as/wasmup-as.json
~~~

Linux/macOS: use python3 -I -B with the same installer and flags, providing
absolute canonical paths to native Node and npm-cli.js. See
[AssemblyScript setup](AS-SETUP.md) for the complete contract.

Use the same Node executable path and version as at installation. The expected
output is Hello from AssemblyScript WASMUP or Hello from a WASMUP
AssemblyScript project. This supports trusted AssemblyScript WASI Preview 1
sources, not arbitrary TypeScript, Node.js APIs, custom transforms or
external package dependencies. The default four-language setup is unchanged.

## Supported experimental hosts

| Native host | Languages | Prerequisites |
| --- | --- | --- |
| Windows x64 | C/C++/Rust/Go + optional Zig and AssemblyScript | Node.js, PowerShell 5.1+, inbox curl.exe and tar.exe, Python 3.12+ with py launcher |
| Windows ARM64 | C/C++/Rust | Native ARM64 Node.js and PowerShell, inbox curl.exe and tar.exe |
| Linux x64 | C/C++/Rust/Go + optional Zig and AssemblyScript | Node.js, GNU/Linux, Python 3.12+ with TLS/gzip/lzma |
| Linux ARM64 | C/C++/Rust/Go + optional Zig and AssemblyScript | Native ARM64 Node.js, GNU/Linux, Python 3.12+ with TLS/gzip/lzma |
| macOS x64 | C/C++/Rust/Go + optional Zig and AssemblyScript | Native Intel Node.js and Python 3.12+ with TLS/gzip/lzma |
| macOS ARM64 | C/C++/Rust/Go + optional Zig and AssemblyScript | Native ARM64 Node.js and Python 3.12+ with TLS/gzip/lzma |

Use a working CA store. On POSIX, all checkout ancestors must be ordinary
directories without group/world write permission; existing .sandbox must
be user-owned with mode 700. npm is only required for optional AssemblyScript installation.

The underlying development implementation passed six native hosted CI jobs:
Windows Server 2022 x64, Windows 11 ARM64 (core only), Ubuntu 24.04 x64/ARM64
and macOS 15 x64/ARM64. The jobs exercised unified setup, runtime smoke and
activation and multi-file project builds for the supported languages; TinyGo
cache isolation was tested on the five four-language hosts. A separate Ubuntu
24.04 x64 job passed the CMake/Ninja sample build and execution. Those checks do not certify consumer PCs or
this separately prepared snapshot's own hosted CI. Ubuntu 22.04 was tested
for the earlier C/C++ flow, not the unified Rust setup.

Zig qualification: fresh pinned installs and single-file/project tests
passed on Windows x64 (local development PC), Linux x64/ARM64 and macOS
Intel/Apple Silicon (hosted CI), 41 focused tests per host. Windows ARM64
Zig remains unqualified; the hosted Windows runners are elevated and the
Zig installer intentionally rejects elevation. These results are for the
underlying development implementation, not native CI of this public snapshot.

AssemblyScript qualification: native installation, single-file and project
smoke tests passed on Windows x64, Linux x64/ARM64 and macOS Intel/Apple
Silicon. Final six-language hosted CI passed 49 tests on each of the four
Linux/macOS hosts (196 total, no failures or skips). On Windows x64, the
AssemblyScript-focused native suite passed 15 tests with one symlink fixture
skipped due to OS permissions. Windows ARM64 AssemblyScript and Zig remain
unqualified. These results apply to the development implementation, not
hosted CI of this separately prepared public snapshot.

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
- External Cargo/Go/Zig/AssemblyScript dependencies, arbitrary CMake projects, other CPU
  architectures, emulation (including Rosetta), musl and WASI Preview 2/3
  are not qualified.
  Native tools and inputs must be trusted; this is not a security sandbox.

## Tests

Run `node --test`. Integration tests skip when matching tools/hosts or explicit
test environment variables are absent. POSIX Rust offline tests can also be
run with `python3 -B test_install_rust_posix.py`. TinyGo, Zig and AssemblyScript installer tests:
`python3 -B -m unittest test_install_tinygo test_install_zig test_install_assemblyscript` (Windows: py -3 -B). Hosted workflows are manual.
The package remains private in npm; no npm publication is configured.

## Licensing

WASMUP source is [MIT licensed](LICENSE). No toolchain binaries, archives,
caches or generated WASM modules are shipped. Preserve upstream notices;
see [attribution](THIRD-PARTY-NOTICES.md) and [distribution review](LICENSE-REVIEW.md).
Binary or linked-WASM distribution requires a separate license inventory.
