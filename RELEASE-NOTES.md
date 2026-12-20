# WASMUP v1.0.0-rc.9

Adds experimental Lua 5.5.1 (upstream MIT) using WASI SDK 34.0 and Wasmtime
50.0.1. Twelve distinct languages, thirteen compiler/toolchain selections
(Go retains both TinyGo and the standard Go compiler).

- Optional Lua installation downloads and verifies the official 398,643-byte
  archive and 59 upstream source files. No global installation or upstream
  runtime modification. Embeds a single Lua text file in a WASI Preview 1
  command with the upstream interpreter; not a separate Lua compiler.
- [Six native host CI](https://github.com/yuta-tashima/wasmup-experimental/actions/runs/50627140824) on commit d8d782a:
  Windows x64/ARM64 38 passed and 2 intentional skips each;
  Linux x64/ARM64 and macOS x64/ARM64 40 passed each.
  Total 236 passed, 0 failed, 4 skipped. Windows hosted runners cover the
  source installer and explicit CLI; ordinary-user Easy Setup passed on
  POSIX hosts and locally on Windows x64, but not qualified on Windows ARM64.
- Basic calculation, standard I/O, arguments/varargs, protected errors,
  exit codes and explicit guest file mappings verified. No shell or
  temporary-file support, native C modules, multi-file packaging, or
  full standard-library qualification. Modern Wasm exception handling
  required; syntax errors are detected at guest runtime.
- Windows x64 local regression: 39 passed, 0 failed, 1 unrelated skipped;
  the retained-receipt fixture subsequently passed separately. An observed
  Hello artifact was 328,523 bytes and passed the visible host-path scan.
- The exact upstream Lua MIT notice is embedded as a custom section and
  included in the companion LUA-LICENSE.txt. This release distributes
  WASMUP source and pins only, not upstream sources or generated binaries.
  See [Lua setup](LUA-SETUP.md) and [license review](LICENSE-REVIEW.md).
- All previous limitations remain, including unsupported native TinyGo,
  COBOL and Fortran on Windows ARM64. No claim that every language is
  qualified on every host or for every standard-library feature.

# WASMUP v1.0.0-rc.8

Adds experimental JavaScript and TypeScript via the upstream Jco 1.44.0
toolchain and WASI Preview 2 Component Model. Eleven distinct languages,
twelve selections (standard Go and TinyGo are two compiler choices).

- Shared opt-in install for JavaScript and TypeScript; native Node.js/npm,
  locked registry tarballs with SHA-512 integrity and no install scripts.
  Acquires 32 verified upstream WASI 0.2.0 WIT files from the pinned official
  componentize-py 0.26.0 crate, without installing Python. Relative Jco
  and WIT paths in the receipt; WIT staged before componentization.
- [Six-host CI](https://github.com/yuta-tashima/wasmup-experimental/actions/runs/50621958047)
  on commit 0f4f991: Windows x64 42 pass / 2 skip; Windows ARM64 41 pass /
  3 skip; Linux x64/ARM64 and macOS x64/ARM64 44 pass each. Total 259 pass,
  zero fail, five intentional skips. Windows hosted runners qualified the
  explicit CLI, not ordinary-user Easy Setup; POSIX qualified both. Windows
  x64 ordinary-user Easy Setup passed locally, Windows ARM64 not yet qualified.
- QuickJS supports explicit WASI stdout/stderr/stdin, argv, exit status and
  local TypeScript module imports in tested commands. Windows ARM64 uses
  QuickJS only; normal console.log is not supported by the tested QuickJS
  path. StarlingMonkey supports ordinary console on all other five hosts.
  Arbitrary Node.js or browser APIs, project installation, automatic
  WIT discovery, general TypeScript type checking and directory mappings
  are not verified. Trusted source only; build-time initialization may execute.
- Windows x64 fresh Jco + WIT installation: 29.202 s, one measurement.
  Local combined regression 58 pass, 0 fail, 0 skip.
- Source-only MIT WASMUP code and pin metadata, no bundled packages, downloaded
  WIT, generated Wasm or upstream runtime binaries. The output-specific
  license obligations of embedded engines remain separate. See
  [Jco setup](JAVASCRIPT-SETUP.md) and [source-only review](LICENSE-REVIEW.md).

---

# WASMUP v1.0.0-rc.7

Adds opt-in experimental Fortran through the pinned upstream LFortran 0.71.0
WAT output and Binaryen 133 assembler; Wasmtime runs the generated WASI
Preview 1 commands. No custom compiler or runtime is distributed.

- Nine distinct languages, ten independently selectable language/toolchain
  entries (Go has two compiler choices). Existing backends remain unchanged;
  this does not qualify every language on every host.
- Windows x64 ordinary-user fresh HTTPS setup and runtime verified locally
  (Fortran installer 46.7 s in one measurement); Windows ARM64 excluded due
  to unavailable native pinned LFortran package.
- [POSIX native qualification](https://github.com/yuta-tashima/wasmup-experimental/actions/runs/50615015389):
  Linux x64/ARM64 (Ubuntu 24.04) and macOS x64/ARM64 (macOS 15) all passed,
  43 Node and 4 Python tests per host. Native Windows x64 local combined
  regression previously passed 50 Node tests and 4 installer tests.
- Intel macOS first run compiled and ran positive cases but used a different
  diagnostic for the unsupported labeled DO program. The corrected test
  preserves rejection, exit status and no-built-output checks. All four
  POSIX jobs passed on the corrected commit 109c6ec.
- Experimental: only single lowercase .f90/.f free/simple fixed-form
  source; standard output, exit handling and limited computations qualified.
  No general Fortran compatibility, stdin, guest arguments, directory
  mappings or multi-file builds. See [Fortran setup](FORTRAN-SETUP.md).
- Source-only MIT WASMUP-owned orchestration and examples; upstream binaries,
  archives and generated Wasm are not included or cleared for redistribution.
  See [source-only license review](LICENSE-REVIEW.md).

---

# WASMUP v1.0.0-rc.6

Adds an explicit upstream standard Go 1.27.4 compiler backend (WASI Preview 1).
Go remains one of eight languages; TinyGo remains the default, with standard
Go available via the optional English CLI selection, standalone installer,
and explicit SDK root. This source-only prerelease retains the prior
language availability and COBOL Windows ARM64 exclusion.

- Verified official upstream Go archives and SHA-256 pins for six native hosts.
- Offline single-source and local-module project builds with standard library,
  goroutines, JSON, stdin/stdout/stderr, explicit guest arguments and directory
  mappings, and preserved guest exit status.
- No external module acquisition, cgo or WASI Preview 2 claim. Source-only
  distribution; no compiler or generated Wasm binaries bundled.
- [Native Go qualification](https://github.com/yuta-tashima/wasmup-experimental/actions/runs/50595071966):
  six jobs passed on the Go code commit 06e9a3b. POSIX (four hosts) exercised
  normal-user installer and Easy Setup, with 41 Node tests passed per host
  (no skips); Python installer tests passed per host. Hosted Windows tested
  verified upstream SDK extraction and explicit compiler/runtime; one
  normal-user Easy Setup integration test intentionally skipped while its
  elevation guard remains unchanged. Windows x64 normal-user installer,
  Easy Setup and 41 Node + 3 Python checks also passed locally.
- The first CI run's four failed jobs were test-path alias comparisons and
  attempting the normal-user receipt test on elevated Windows; Go runtime
  integration passed in those jobs. The corrected matrix passed.
- Windows ARM64 normal-user installation remains unqualified; the native
  CLI/runtime is verified independently of TinyGo. WSL is not counted as
  Windows native support. No all-language release matrix is implied.

See [Standard Go setup](GO-SETUP.md) and [upstream notices](THIRD-PARTY-NOTICES.md).

---

# WASMUP v1.0.0-rc.5

Extends opt-in experimental COBOL from Windows x64 to native Linux x64/ARM64 and macOS Intel/Apple Silicon. Windows ARM64 COBOL remains excluded; other language availability is unchanged. Existing rc.4 language selection and experimental Python support are retained.

- Native POSIX compiler and local WASI library build using the same upstream source pins, with platform-specific prerequisites.
- Private .sandbox creation matching Easy Setup's existing owner/mode requirements; no relaxation of the standard-user security checks.
- Preserve the GNU utilities selected on macOS instead of overriding their PATH.
- Integration exercises language selection, fresh COBOL source build, receipt reuse, multi-source calls, decimal arithmetic, arguments and files. See [current evidence](COBOL-SETUP.md#platforms-and-verification).
- Source-only distribution remains unchanged; generated Wasm and third-party toolchains are not included. See the [COBOL scope and license constraints](COBOL-SETUP.md).

Verification: [COBOL five-host integration](https://github.com/yuta-tashima/wasmup-experimental/actions/runs/50573343141) passed on all five enabled hosts (139 passed, 0 failed, 1 POSIX-only test skipped on Windows; macOS Intel passed on retry after a source-server connection timeout). Windows CI exercises the explicit common-toolchain installation and receipt reuse; fresh standard-user Easy Setup is not covered by that job. The rc.4 release and diagnostic history are retained. This does not qualify full COBOL language compatibility or all eight languages on all hosts.

---

# WASMUP v1.0.0-rc.4

Source-only experimental prerelease. Adds opt-in COBOL (WASI Preview 1) through GnuCOBOL 3.2 and language selection at setup. Python (WASI Preview 2) and the six existing languages are retained.

- Native Windows x64 COBOL only. Other five native hosts are not enabled. No claim of full COBOL compatibility.
- First-time build stages measured 679, 699, 712 and 814 seconds, excluding downloads and prerequisite setup. Uses pinned official source archives, pinned MSYS2 base and signed rolling UCRT64 packages; reuses verified common SDK/Wasmtime.
- Tests cover decimal arithmetic, arguments/stdin, sequential files, explicit mappings, static linked source modules, guarded CALL signatures and CANCEL. Indexed I/O, screen, native processes, XML/JSON and dynamic Wasm-component loading are not supported.
- Choose languages interactively or explicitly; COBOL is never installed automatically.
- Source-only distribution; upstream tools and generated Wasm are not included. See [COBOL setup](COBOL-SETUP.md) and [license review](LICENSE-REVIEW.md).

Local Windows x64 qualification of the public candidate: COBOL/selection tests 26 passed, zero failed or skipped, using the previously verified toolchain. A fresh installation from the public candidate succeeded on native Windows x64, including the final Hello build and run (712 seconds for the seven build/verification stages, excluding downloads and prerequisite setup). Other native hosts remain unqualified.

---

# WASMUP v1.0.0-rc.3

Source-only experimental prerelease. Adds Python via componentize-py 0.26.0 (WASI Preview 2) and Wasmtime 50.0.1. The existing six languages remain WASI Preview 1. Java remains withdrawn; historical tags are unchanged.

## Changes

- Python single-file and pyproject.toml builds and runs, explicit guest arguments and directory mappings.
- Pinned upstream installation plans for six native hosts; relative Python receipts and PATH-based Wasmtime discovery.
- TinyGo and Zig default single-file builds suppress debug paths using upstream flags.
- Windows ARM64 requires native Rust/MSVC and a one-time upstream compiler source build; the final CI job took 17 minutes 16 seconds including setup and tests.
- Python is experimental: dynamic imports and some native extensions are unsupported; dependencies must be prepared separately. Build only trusted sources. See README for setup and limitations.

## Verification

[Final Python native integration](https://github.com/yuta-tashima/wasmup-experimental/actions/runs/50023723787): all six native hosts passed. This is not full CPython compatibility or a seven-language qualification on every host. Windows x64 regression: 60 passed, 12 skipped, zero failures. No compiler binaries or generated Wasm are distributed.

---

# WASMUP v1.0.0-rc.1

WASMUP builds and runs WebAssembly commands for WASI Preview 1. This
source-only candidate adds a checkout-local Node.js runtime API and
per-command selection of optional language tools in Easy Setup.

## What's new

- Import `runWasiModule` from `runtime.mjs` to run an existing command using
  an absolute path to a trusted Wasmtime executable. The synchronous API
  passes literal guest arguments and returns the exit status, signal,
  output and process error. It supports inherited streams and captured
  text or binary I/O. [Runtime API](RUNTIME-API.md)
- Supply an independently trusted SHA-256 pin to verify the module and
  execute a temporary snapshot of those bytes. Optional controls cover
  fuel, linear memory, guest and host deadlines, captured output and a
  restricted WASI capability profile. [Execution controls](RUNTIME-API.md#optional-execution-controls)
- Start with a ready C/C++ selection, then use
  `node setup.mjs --with <language> <run-or-result.json> <command>`. The four
  choices are `rust`, `tinygo`, `zig` and `assemblyscript`.
  `--install-language` explicitly runs the chosen pinned installer.
  [Optional language setup](EASY-SETUP.md#optional-languages)

## Installation and migration from v0.9 Experimental

Use a trusted source checkout and a native standard-user shell with
Node.js 22 or 24. Run `node setup.mjs --check` for prerequisites,
`node setup.mjs --install-c-cpp` to opt into installation, then
`node setup.mjs doctor` and `node setup.mjs run hello.c`. Windows C/C++
uses the inbox tools without Python. Linux and macOS C/C++ require native
Python 3.12+ with TLS and archive support. Installation fetches pinned
tools from their upstream sources. [Installation and offline reuse](EASY-SETUP.md)

The C/C++ short commands, explicit legacy CLI selectors, full/core setup
and shell activation remain available. Keep existing trusted tool runs in
place. In a new checkout, run
`node setup.mjs --select-c-cpp "<retained-run>/result.json"` to establish a
local selection. Receipts contain absolute paths. For Rust, TinyGo, Zig
or AssemblyScript, provide the existing optional receipt with each
`--with` command. AssemblyScript requires the exact Node path and
version in its receipt. Use the existing combined selection or explicit
legacy selectors for polyglot projects. [Project commands](PROJECT-BUILDS.md)

The runtime API is a relative ESM file import from the source tree.
API options do not become CLI flags. Apps switching from a CLI
subprocess should handle the returned process error, signal and nonzero
exit status, and request inherited stdio if they need interactive I/O.
Guests that inspect `argv[0]` may see the snapshot name `module.wasm`
when a pin is supplied.

## Platforms and verification

| Native host | Available C/C++ setup path | Observed evidence and candidate limits |
| --- | --- | --- |
| Windows x64 | Easy Setup and standalone PowerShell | v0.9 passed fresh-checkout C/C++ Easy Setup without Python on PATH. During v1.0 development, all six language Hello builds and runs passed using existing tools, including pinned, controlled runtime API runs with captured and inherited I/O. The v1.0 standard-user Easy Setup and new optional commands still require native verification. |
| Windows ARM64 | Native C/C++ and Rust core paths are pinned | v1.0 native qualification remains open. Native TinyGo is unavailable. Zig and AssemblyScript remain unqualified on this host. |
| GNU/Linux x64 and ARM64 | Native Python installer and Easy Setup | v0.9 development CI exercised both native architectures. v1.0 runtime, CLI and setup qualification remains open. The pinned builds target GNU/Linux. musl and a general distribution/ABI support floor are unverified. |
| macOS Intel and Apple Silicon | Native Python installer and Easy Setup | v0.9 development CI exercised both native architectures. v1.0 runtime, CLI and setup qualification remains open. Use native tools and a native shell on Apple Silicon. |

Independent Windows x64 source-candidate verification (Node.js 24.19.0,
Wasmtime 50.0.1, existing pinned tools): 211 Node.js tests, 203 passed,
0 failed, 8 skipped; 36 Python unittest test methods, 35 passed,
0 failed, 1 skipped. The six-language native Hello verifier passed all
27 checks during development. The full selected post-fix regression
passed. This is a prerelease, not a general platform qualification.

The remaining gates include standard-user native Easy Setup and new
optional-language commands, fresh installs, clean consumer hosts,
native CMake/Ninja, excluded legacy source smokes, other native hosts,
and public CI. Earlier hosted results describe the versions and hosts
tested at the time. See the language guides for prerequisites.

## Limits

Use trusted tools, source, projects and receipts. Receipt selection uses
installation-time evidence and does not continuously rehash installed
executables. A module pin checks byte identity against the supplied digest.
The restricted profile configures Wasmtime guest capabilities. Host
isolation, native process integrity and process-tree termination remain
the caller's responsibility. Runtime checks exercised environment and
preopen restrictions. Network and threading restrictions were configured
without native behavioral probes. The supported guest interface is WASI
Preview 1 commands.

The source snapshot preserves the MIT license and third-party notices.
Toolchain archives come directly from upstream, and generated Wasm stays
with the local build. Setup retains runs and build outputs.
[Third-party notices](THIRD-PARTY-NOTICES.md)
