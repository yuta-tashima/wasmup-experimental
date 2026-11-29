# WASMUP v0.1.0 — Experimental

Compile a single C or C++ source file to WebAssembly/WASI Preview 1 and run it
with Wasmtime, or run an existing `.wasm` module. This experimental source-only
snapshot is licensed under [MIT](LICENSE). It is intended for developers evaluating
the bounded flow below. Consumer machines remain unqualified.

No toolchain, runtime, archive, generated Wasm or npm package is distributed here.
Explicit installation downloads WASI SDK 34 and Wasmtime 50.0.1 directly from
their official upstream GitHub releases over HTTPS and checks pinned SHA256 and
archive metadata. The installer requires both C and C++ Hello runs before PASS.
See [pins and provenance](OFFICIAL-PINS.md), [upstream notices](THIRD-PARTY-NOTICES.md)
and [distribution license review](LICENSE-REVIEW.md). No upstream endorsement is implied.

## Tested scope

| Host | Observed evidence inherited from the reviewed implementation | Limits |
| --- | --- | --- |
| Windows x64 | Windows Server 2022 hosted CI and a Windows development PC; fresh-checkout installation, saved selection and fresh PowerShell sessions | No clean standard-user PC qualification |
| Linux x64 | Ubuntu 22.04/glibc 2.35 and 24.04/glibc 2.39 hosted CI with provisioned Python 3.12 | No general distribution, CPU or ABI floor; musl and ARM Linux excluded |
| macOS arm64 | Native arm64 hosted macOS 15 CI | No consumer Mac qualification; Intel and Rosetta excluded |

The reviewed implementation passed a manual five-job hosted installation workflow
on these hosts. That is historical implementation evidence; this sanitized snapshot
has not itself been run in hosted CI. Local snapshot verification is described
below. Hosted success does not establish consumer prerequisite, permission, TLS,
DLL or macOS security-prompt readiness.

The supported trial is single-file `.c`/`.cpp` compilation and execution of
Preview 1 `.wasm`. Rust/TinyGo adapters and examples are development prototypes
outside first-time setup qualification. Multi-file builds, dependency management,
arbitrary compiler flags, Preview 2/3, Component Model and cross-language linking
are outside this trial. Native compilers and programs must be trusted; this tool
does not provide a security boundary for hostile inputs.

## Prerequisites

Use an ordinary private, user-owned checkout, with several GiB free per retained
attempt and HTTPS access to GitHub release assets and redirects. Run commands from
the checkout. Do not elevate to administrator/root. Native Node.js is required for
the CLI; Node 22 was used in macOS CI and Node 24 in local Windows verification.
Other versions are unqualified. No npm dependencies or `npm install` are needed.

Windows requires x64 Windows PowerShell 5.1+ and inbox `curl.exe`/`tar.exe`.
Linux requires GNU/Linux x86_64 and Python 3.12+ with TLS, gzip, lzma and a working
CA store. macOS requires native arm64 Python 3.12+ with those modules and native
arm64 Node, outside Rosetta. Homebrew and the Xcode SDK are not installer prerequisites.
On POSIX, the checkout and every ancestor must lack group/world write permission;
an existing `.sandbox` must be an ordinary directory with mode 700. A shared `/tmp`
checkout is unsuitable.

## Windows x64

```powershell
node --version
node -p "process.platform + '/' + process.arch"
powershell.exe -NoProfile -File .\install.ps1 -Plan
powershell.exe -NoProfile -File .\install.ps1 -Install
# Replace the placeholder with the successful install's printed Retained run:
$run = '.sandbox\c-hello-<actual-GUID>'
node .\cli.mjs --toolchain-root $run doctor
node .\cli.mjs --toolchain-root $run run .\hello.c
node .\cli.mjs --toolchain-root $run run .\hello_cpp.cpp
```

Require `clang`, `clang++` and `wasmtime` to report available and both programs
to print `Hello from WASMUP` / `Hello from C++ WASMUP`. Windows `doctor` can return
zero with missing tools and also lists out-of-scope Rust/TinyGo. Its exit status
alone is insufficient.

Optional saved selection and session-local command:

```powershell
.\install.ps1 -SelectToolchain $run
. "$env:LOCALAPPDATA\WASMUP\activate.ps1"
wasmup run .\hello.c
wasmup run .\hello_cpp.cpp
```

Selection creates new `selection.json` and `activate.ps1` under local app data.
It refuses an existing destination or redirected ancestors. Activation refuses
an existing `wasmup` command; resolve any collision explicitly before use.
Dot-source activation in each new PowerShell session. It edits neither PATH nor
profiles. Execution policy still applies. Setup and receipts store absolute paths;
keep Node, checkout, selection and installed run in place. For another selection,
use `-UserDirectory <fresh-absolute-directory>` whose parent exists, then activate
the printed script in a fresh shell. See [Windows details](C-HELLO.md).

## Linux x64

```sh
python3 --version
python3 -B install-linux.py --plan
python3 -B install-linux.py --install
# Replace with the successful install's actual Retained run:
run='.sandbox/linux-c-hello-<actual-name>'
node cli.mjs --toolchain-root "$run" doctor
node cli.mjs --toolchain-root "$run" run hello.c
node cli.mjs --toolchain-root "$run" run hello_cpp.cpp
```

## macOS Apple Silicon

```sh
uname -m
python3 --version
python3 -c 'import platform; print(platform.machine())'
node -p process.arch
python3 -B install-macos.py --plan
python3 -B install-macos.py --install
# Replace with the successful install's actual Retained run:
run='.sandbox/macos-c-hello-<actual-name>'
node cli.mjs --toolchain-root "$run" doctor
node cli.mjs --toolchain-root "$run" run hello.c
node cli.mjs --toolchain-root "$run" run hello_cpp.cpp
```

Architecture checks must show arm64. Installer host checks reject Intel/Rosetta.

## Build and run

Selected mode uses only that run's SDK, explicit sysroot and Wasmtime, with no
PATH fallback. Each build creates a fresh `<run>/workspace/cli-<unique>/` directory.
To build separately (PowerShell uses `$run`):

```sh
node cli.mjs --toolchain-root "$run" build hello_cpp.cpp
# Copy the actual path printed after Built:
node cli.mjs --toolchain-root "$run" run '<actual-module-path>'
```

Source/module runs propagate program exit status; compile failure returns 1.
Receipts validate installation-time checks and expected paths, but do not rehash
installed tools during later selection. Select only successful, trusted, unmodified
runs. Without explicit selection, development discovery can use `.toolchains/`
or PATH and writes to `dist/`, where same-name outputs may be replaced.

## Failure handling and limitations

- Plan/help modes are read-only and do not establish readiness. Installation needs
  explicit `-Install` / `--install`. Keep TLS and checksum verification enabled.
- Stop after failures and inspect the retained run. Windows may leave partial
  files without a FAIL receipt; Python writes FAIL receipts after run creation,
  but early failures may have none. Never select a failed run.
- Offline reuse accepts `-Install -ArchiveDirectory '<archive-directory>'` on
  Windows, or `--install --archive-directory '<archive-directory>'` on POSIX.
  Both exact host archives are required and their hashes are still checked.
- Every attempt retains downloads, tools and outputs. There is no automatic
  update, cleanup, relocation support or uninstaller. Inspect paths before manually
  removing unwanted runs. Keep selected runs. Logs/receipts can contain private
  absolute paths; review them before sharing.
- SHA256 checks do not verify signatures or attestations. Archive guards and
  successful smoke checks do not certify arbitrary native tools or WASI programs.
- `bootstrap.ps1` is retired. The older sandbox-bootstrap plan/hash helper and
  synthetic JavaScript archive preflight are not the native installers; the latter
  does not support official SDK archives and does not inflate/CRC-check ZIP payloads.

## Verification and development

```sh
node --test --test-reporter=tap
```

Python offline suites are invoked by the Node suite (`py -3` on Windows,
`python3` elsewhere). Integration tests skip when matching tools/hosts or opt-in
environment variables are absent. No npm package publication is configured;
`package.json` remains `private: true`.

For fresh Windows archive-reuse coverage:

```powershell
$env:WASMUP_TEST_ARCHIVES = '<trusted-directory-with-both-pinned-Windows-archives>'
node --test --test-reporter=tap
# Optional additional selected-tool check using an actual successful run:
$env:WASMUP_TEST_TOOLCHAIN_ROOT = '<successful-run-directory>'
node --test sandbox-cli.integration.test.mjs
```

This snapshot is independently tested on Windows x64 with Node 24.19.0,
Python 3.12.10 and Windows PowerShell 5.1 from a separate source-only copy.
The full run reports 79 tests: 66 passed, 13 skipped, zero failed. Eight skips
are development-tool discovery tests without the development tool cache; four
are Linux/macOS host-only checks and one is the opt-in selected Windows tool test.
A separate run of the selected Windows integration file passes all three tests
with the fresh installed fixture. Those three overlap full-suite checks and are
not added to its totals. Both Python offline suites pass within the full run.
The tested flow reuses retained hash-verified official Windows archives; it is
not an online-download or clean-PC test. Linux/macOS offline Python tests run
on Windows; native Linux/macOS execution is inherited evidence, not repeated here.
The shipped workflows are manual and have not been dispatched for this snapshot;
runner labels, prerequisites and architecture assertions need rechecking before use.

## Licensing and distribution

WASMUP source is [MIT licensed](LICENSE), copyright 2026 WASMUP contributors.
Upstream software has its own terms. Preserve all notices in downloaded archives.
[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) preserves attribution and exact
upstream review references. It is not a complete binary redistribution notice bundle.
Do not distribute caches, installed tools, images, archives or linked Wasm outputs
as part of this source snapshot; each requires its own inventory and notice review.
