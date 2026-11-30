# Selected Zig 0.17.1 builds (v0.6.0 experimental)

Zig has a standalone installer for `wasm32-wasi` (WASI Preview 1). The CLI
accepts `--zig-root` for single-file `build` and `run` and for `build-project`
and `run-project` with a trusted `build.zig`. The release pins cover native
Windows, Linux and macOS on x64 and ARM64. The first native installer
qualification was on Windows x64.

## Read-only plan

From the checkout, request a plan for the current host or one of the six pinned
hosts. Planning reads the checked-in manifest and prints the exact HTTPS URL,
archive size in bytes, SHA256, target and run directory pattern. It needs neither
network access nor write access.

```sh
node zig-plan.mjs --plan
node zig-plan.mjs --plan --host win32/x64
```

Host names are `win32/x64`, `win32/arm64`, `linux/x64`, `linux/arm64`,
`darwin/x64` and `darwin/arm64`. The native installer also accepts `--plan` and
automatically selects the native host. The bytes and digests in the
[checked-in manifest](scripts/official-pins-zig.json) are from the
[Zig download index](https://ziglang.org/download/index.json).

## Install Zig

Use a standard PowerShell session with Node.js and 64-bit Python 3.12 on a
trusted checkout. The install needs HTTPS access to `ziglang.org` and free disk
space for the archive, expanded compiler, and local caches. On Linux and macOS,
use `python3` in place of `py -3.12`. The POSIX installer requires a user-owned
`.sandbox` with mode `0700` and checkout ancestors without group or other write
access.

```powershell
py -3.12 install-zig.py --plan
py -3.12 install-zig.py --install
```

Each attempt retains a new `.sandbox/zig-setup-<unique-id>` and prints its full
path. The installer checks the exact byte count and SHA256 before opening the
ZIP or TAR.XZ. It preflights paths and entry types before writing the extracted
files, rejects links and collisions, and limits archive expansion. The compiler
and both Zig caches stay in the run directory. The installer runs with user
privileges and leaves global PATH and settings untouched.

For Windows x64 qualification, record the installer exit code and the run's
`result.json`. A successful receipt has `status: "PASS"`, `host: "win32/x64"`,
`versionOutput: "0.17.1"`, and the path to `hello.wasm`. The smoke compiles
[`hello.zig`](hello.zig) using `zig build-exe -target wasm32-wasi -lc`. Libc
`puts` writes `Hello from Zig WASMUP` to stdout when executed. The installer
uses Node.js to validate the WebAssembly binary and check its `_start` export
and WASI `fd_write` import. `PASS` covers compilation and module validation.
Native Windows x64 installer runs returned `PASS`. A generated `hello.wasm`
also ran with Wasmtime 50.0.1 and printed the expected greeting. The smoke uses the C declaration and
entry point forms described in the
[Zig 0.17.1 language reference](https://ziglang.org/documentation/0.17.1/).

## Build and run a single source file

Use native Node.js and the exact run directories printed by the existing C/C++
installer and `install-zig.py`. Point `--zig-root` at the directory containing
Zig's `result.json`.

```powershell
$cRun = '.sandbox\c-hello-<actual-GUID>'
$zigRun = '.sandbox\zig-setup-<actual-id>'
node .\cli.mjs --toolchain-root $cRun --zig-root $zigRun doctor
node .\cli.mjs --toolchain-root $cRun --zig-root $zigRun build .\hello.zig
node .\cli.mjs --toolchain-root $cRun --zig-root $zigRun run .\hello.zig
```

An existing `--selection-file <selection.json>` can supply the C/C++ run in
place of `--toolchain-root`. Pass `--zig-root` on each Zig invocation. The
selection check requires a local `PASS` receipt for the native host, exact
version, target, pinned asset and canonical run, with the expected compiler and
library directory. `doctor` reports Zig when requested and probes the selected
compiler for `0.17.1`. Treat installer runs as trusted local directories.

`build` compiles and validates the module, then prints its path. `run` performs
a fresh build and invokes Wasmtime from the selected C/C++ run. Each attempt
uses its own `workspace/zig-*` directory under the C/C++ run for the output,
Zig caches, temporary files and home. The compiler runs with an empty `PATH`
and isolated Zig settings. Source files and previous outputs remain intact.

## Build and run a trusted Zig project

Use the same C/C++ and Zig selections as for single-file builds. Supply the
manifest path explicitly.

```powershell
node .\cli.mjs --toolchain-root $cRun --zig-root $zigRun build-project .\examples\project-zig\build.zig
node .\cli.mjs --toolchain-root $cRun --zig-root $zigRun run-project .\examples\project-zig\build.zig
```

The example imports a greeting from a second Zig source file and links Zig's
WASI libc. Its build script uses `b.standardTargetOptions` to accept the
CLI's `-Dtarget=wasm32-wasi` and `b.installArtifact` to install the single
executable, named `wasmup`, under the supplied prefix. [Example build script](examples/project-zig/build.zig)

- Pass an existing regular file named exactly `build.zig`. Use a self-contained
  project with Zig source files and the selected compiler's standard library.
  Support excludes `build.zig.zon`, package dependencies, custom install
  layouts, and additional build or runtime arguments.
- WASMUP verifies the selected compiler's receipt and version, then runs
  `zig build install -Dtarget=wasm32-wasi` from the manifest directory with a
  fresh prefix, local and global Zig caches, temporary files, and home
  directories under the C/C++ workspace. That workspace must be outside the
  source project. Both Zig and Wasmtime are launched by absolute path with
  an empty PATH and without a shell.
- WASMUP passes `--system` with a fresh, empty package directory to disable Zig's
  built-in package fetching. If Zig rejects that option, the build fails.
  The only accepted output path is
  `workspace/project-zig-*/install/bin/wasmup.wasm` in the current attempt.
  WASMUP checks for a regular file and validates the WebAssembly before
  printing `Built: <path>`. `run-project` builds again, runs the module with
  the selected Wasmtime, and returns the guest's exit status.

**Run only trusted projects.** A `build.zig` script runs as native code with
your account's permissions. WASMUP places its own build files outside the
source tree and retains earlier outputs. Source and artifact preservation
depend on the build script honoring the supplied paths. Zig's package flag
does not restrict network access, file writes, or subprocesses initiated by
the script.

## Tests

```powershell
node --test zig-plan.test.mjs zig-single-file.test.mjs zig-project.test.mjs
py -3.12 -B -m unittest -v test_install_zig
```

The fixtures exercise all six plans, ZIP and TAR.XZ extraction and rejection,
and receipt validation using fixture WASM. Native installation and compilation
with the upstream archive require a separate run.

To test the CLI against already installed toolchains, set both run directories
in the test shell. The integration tests exercise compile-only and run, literal
paths, poisoned tool settings, failure handling, guest exit status, and
preservation of sources and artifacts. The native project checks have passed
on Windows x64, Linux x64/ARM64, and macOS x64/ARM64. Windows ARM64 remains
unqualified; see the evidence matrix below.

```powershell
$env:WASMUP_TEST_TOOLCHAIN_ROOT = $cRun
$env:WASMUP_TEST_ZIG_ROOT = $zigRun
node --test zig-single-file.integration.test.mjs zig-project.integration.test.mjs
```

## Native qualification evidence

The underlying development implementation passed fresh Zig installation and
41 focused CLI/project tests on each of Windows x64 (local development PC),
Linux x64 and ARM64, and macOS Intel and Apple Silicon (hosted CI).
205 tests passed, with no failures or skips. The separately prepared
public source snapshot has not itself passed hosted native CI.

Windows ARM64 has a pinned official asset, but native Zig installation and
execution remain unqualified. Hosted Windows CI runs elevated, which the
standard-user installer intentionally rejects. Do not disable this check.
Windows ARM64 C/C++/Rust support is unchanged; Go remains unsupported there.
No consumer-machine certification is implied.
