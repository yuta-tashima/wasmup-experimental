# Experimental JavaScript / TypeScript (rc.8)

This is an opt-in source-level experiment in rc.8. All six native hosts
passed Jco CLI/runtime qualification. Ordinary-user receipt-based Easy Setup
passed on Linux and macOS (both x64/ARM64) and locally on Windows x64.
Windows ARM64 ordinary-user Easy Setup remains unqualified.

## Install

Use an existing native Node.js and npm CLI. The experiment was tested with
Node v24.19.0, npm 11.17.0, Jco 1.44.0 and Wasmtime 50.0.1.
Run with an existing absolute output directory:

```powershell
node install-javascript.mjs <absolute-npm-cli.js> <absolute-existing-directory>
```

Alternatively select one or both languages (they share one Jco installation):

```powershell
node setup.mjs --install-languages javascript typescript --npm-cli <absolute-npm-cli.js>
```

The installer creates a unique directory, checks the pinned npm lock (220
registry tarballs, SHA-512 integrity), installs only the applicable native
dependencies via npm ci --ignore-scripts, disables audit/funding prompts and
uses isolated npm config and cache. It does not install packages globally.
Version probe and installation PASS is **not** a runtime qualification.
Windows x64 fresh setup including WIT took about 29 seconds, one recorded
measurement (the earlier npm-only setup took about 35 seconds).
The tree and logs are retained; no automatic cleanup.

## Build/run

First select or install the common C/C++ runtime as usual. The receipt-based
setup uses the verified default WIT command world:

```powershell
node setup.mjs --with javascript <Jco-retained-run> run research/javascript/console-cli.js
node setup.mjs --with typescript <Jco-retained-run> run research/javascript/console-cli.ts
```

On Windows ARM64, the default is QuickJS; use hello-wasi.js or
hello-wasi.ts instead of console examples. On all other hosts the default is
StarlingMonkey. For custom WIT or explicit backend, select the existing common
runtime and Jco CLI entry directly:
For WASI CLI tests, provide official WASI 0.2.0 WIT deps in the WIT directory,
with a command world:

```wit
package wasmup:example;
world command { include wasi:cli/command@0.2.0; }
```

The installer fetches the exact upstream componentize-py 0.26.0 crate from
crates.io, verifies the archive SHA-256, extracts 32 individually hashed WASI
0.2.0 WIT files and the source license, and generates a command world. It
never installs Python or componentize-py. The WIT directory and Jco entry
are referenced by relative paths in a host-specific v2 receipt. The selected
WIT is revalidated when reused. The crate and WIT are downloaded by the user,
not included in the WASMUP source archive.

```powershell
node cli.mjs --toolchain-root <common-run> --jco-cli <absolute-jco-dist-jco.js> --js-wit <absolute-wit-directory> run <file.js> -- arg1 "two words"
node cli.mjs --toolchain-root <common-run> --jco-cli <absolute-jco-dist-jco.js> --js-wit <absolute-wit-directory> --js-backend quickjs build <file.ts>
```

The source must export the selected WIT world interface. For example, StarlingMonkey:

```javascript
export const run = {run(){console.log("hello");}};
```

QuickJS currently supports explicit WASI imports, including stdout, stderr, stdin,
argv and result-based failure. See research/javascript/direct-cli.ts.
Ordinary console.log is not supported by the tested QuickJS path: unbundled JS
has no console, and bundled TS adds an unsupported jco:node/console import.
Do not promise general Node.js compatibility. For ordinary console, use
StarlingMonkey (the default), where supported. TypeScript is transpiled but not
type-checked. Top-level code may execute/snapshot at component build time;
these commands are for trusted source and WIT, not untrusted compilation.
Do not pass arbitrary external WIT trees. WIT is copied into the fresh build
workspace, only regular .wit files, with size/count/depth bounds. The selected
source stays in its own directory for local module resolution. Build output is
checked for the component header, with runtime validation performed by Wasmtime
on execution. The header check alone is not a complete validator.

CLI support: build for WIT-defined component; run for WASI command; guest
arguments following --; inherited stdin/stdout/stderr; runtime exit status.
No directory mappings or arbitrary WIT discovery; no Node builtins guarantee,
npm project install, TypeScript type checking, or arbitrary script entrypoint.
Explicit Jco selection cannot be combined with AssemblyScript or other
language-specific selectors. No default .ts dispatch change.

## Qualification

- Windows x64: Jco QuickJS command (JS, TS, arguments, stdin, stdout, stderr,
  controlled failure exit code 1, one local TS import); StarlingMonkey ordinary
  JS console tested through WASMUP CLI.
- Linux x64/ARM64, macOS x64/ARM64: native CLI and Easy Setup passed, 44 tests per host.
- Windows ARM64: native QuickJS command and local TS import passed;
  StarlingMonkey Wizer win32-arm64 is absent and selection rejects it.

The exact public [qualification run](https://github.com/yuta-tashima/wasmup-experimental/actions/runs/50621958047)
on commit 0f4f991 passed 259 tests, failed 0 and skipped 5. Windows x64 had
42 passes and two skips (ordinary-user setup checks); Windows ARM64 had 41
passes and three skips (also the unsupported StarlingMonkey console check).
Both hosted Windows runners explicitly install the pinned toolchain rather
than bypassing standard-user Easy Setup guards. Local Windows x64 regression
passed 58 tests including existing Go and Fortran.

The [source-only license review](LICENSE-REVIEW.md) covers this release scope.
The lock records npm license metadata; it is not a complete inventory of
embedded runtimes. Review exact output-specific upstream terms before
redistributing generated Wasm or downloaded toolchains.
