# C, C++, Rust, Go, Zig and AssemblyScript project builds

Pass the path to `wasmup.json` for C/C++, `Cargo.toml` for Rust, `go.mod` for Go, `build.zig` for Zig, or `wasmup-as.json` for AssemblyScript to `build-project` or `run-project`. Optional CMake builds use their own commands. Use the actual retained installer runs in place of the example paths.

## C and C++

Select an existing successful C/C++ installation.

```sh
node cli.mjs --toolchain-root "<existing-install-run>" build-project examples/project-c/wasmup.json
node cli.mjs --toolchain-root "<existing-install-run>" run-project examples/project-cpp/wasmup.json
```

Use `--selection-file "<selection.json>"` in place of `--toolchain-root` if you already have a saved selection. The commands use the selected SDK and Wasmtime without downloading tools, installing anything, or changing PATH.

### Manifest version 1

```json
{
  "version": 1,
  "name": "hello-project-c",
  "language": "c",
  "sources": ["src/main.c", "src/message.c"],
  "includeDirs": ["include"]
}
```

| Field | Requirement |
| --- | --- |
| `version` | The number `1`. |
| `name` | The output file stem. Start with an ASCII letter or digit and use only ASCII letters, digits, underscores, and hyphens. Windows device names are reserved. |
| `language` | `"c"` for `.c` sources or `"cpp"` for `.cpp` sources. |
| `sources` | A nonempty array of literal source file paths with the matching lowercase extension. Each file can appear only once. |
| `includeDirs` | An optional array of existing directory paths. Use `"."` for the manifest directory. Defaults to an empty array. |

Resolve paths from the directory containing the manifest. Either slash style works. Spaces, apostrophes, and brackets are literal. The CLI rejects absolute paths, `..` segments, paths that resolve outside the project directory, unknown or repeated manifest keys, and mixed source languages. The schema provides no compiler or linker flags, dependency resolution, or build hooks.

The path checks apply to manifest entries. Use source from projects you trust. The compiler still resolves source-level includes using its normal rules.

## Optional CMake builds (v0.5.0 experimental)

Select an existing successful C/C++ installation with `--toolchain-root` or `--selection-file`. In the current process environment, set `WASMUP_CMAKE` and `WASMUP_NINJA` to the absolute paths of existing CMake and Ninja executables (`.exe` on Windows). WASMUP uses those paths directly, with no tool discovery on PATH, installation, or saved tool settings.

```sh
export WASMUP_CMAKE=/absolute/path/to/cmake
export WASMUP_NINJA=/absolute/path/to/ninja
node cli.mjs --toolchain-root "<existing-install-run>" build-cmake examples/project-cmake/CMakeLists.txt hello-project-cmake
node cli.mjs --toolchain-root "<existing-install-run>" run-cmake examples/project-cmake/CMakeLists.txt hello-project-cmake
```

Pass an exact regular `CMakeLists.txt` and one executable target. The target must start with an ASCII letter or digit and may contain ASCII letters, digits, underscores, and hyphens. Windows device names are reserved. The CLI accepts no additional CMake, Ninja, compiler, or runtime flags. Initial qualification covers the self-contained sample, which links a C library into a C++ executable and keeps its target and output names aligned.

Each invocation creates `<existing-install-run>/workspace/cmake-*/` outside the source project. WASMUP configures with explicit source and build directories, Ninja, and the selected SDK's `share/cmake/wasi-sdk-p1.cmake`. It builds the requested target and accepts exactly one output at `bin/<target>.wasm` or `bin/<target>`. It validates the WebAssembly bytes and, for a suffixless output, creates a separate `.wasm` copy without replacing any file. It then prints `Built: <path>`. `run-cmake` then uses the selected Wasmtime.

Run only trusted CMake projects and tools. CMake scripts are executable code and can fetch dependencies, write to the source tree or elsewhere, and override the supplied options. WASMUP itself creates the build tree without editing the source or changing PATH. This workflow provides neither sandboxing nor an offline guarantee.

## Offline Cargo builds (v0.5.0 experimental)

Select existing successful, host-matching C/C++ and Rust installs. The C/C++ receipt supplies Wasmtime and the build workspace. The Rust receipt supplies the pinned toolchain.

```sh
node cli.mjs --toolchain-root "<existing-install-run>" --rust-root "<existing-rust-run>" build-project examples/project-rust/Cargo.toml
node cli.mjs --selection-file "<combined-selection.json>" run-project examples/project-rust/Cargo.toml
```

A combined selection from `setup.mjs` contains both `toolchainRoot` and `rustRoot`. The sample has a checked-in `Cargo.lock`, a `src/main.rs` entry point and a separate greeting module.

- Use one standalone package with the default binary in `src/main.rs`. Other targets, workspaces, packages nested under another `Cargo.toml`, and build scripts are outside this increment.
- Use a `[package]` table with a portable `name` and a `version`. The supported optional fields are `edition`, `rust-version`, `description`, `license`, Boolean `publish`, and `build = false`. Use bare keys and single-line quoted strings without escapes. An empty `[dependencies]` table is optional. Local path, registry, Git, development, build and target-specific dependencies are unsupported.
- Keep a matching `Cargo.lock` in the source project. The command requires the file to exist and passes `--locked` so Cargo fails if the lockfile needs an update. The CLI accepts only the manifest path and the WASMUP selection options.

WASMUP launches the actual Cargo executable beside the selected `rustc` and sets `RUSTC` to that compiler's absolute path. Cargo runs with `--target wasm32-wasip1 --locked --offline` and a new `CARGO_HOME` and target directory under the invocation's output directory. The build workspace must be outside the source project. The Cargo process uses an empty PATH and ignores inherited Cargo, Rustup, compiler and linker overrides. Rust uses the selected toolchain's self-contained WASI target. [Rust WASI Preview 1 target](https://doc.rust-lang.org/stable/rustc/platform-support/wasm32-wasip1.html)

Cargo searches its working directory and its ancestors for configuration. WASMUP starts it in the fresh output directory and rejects either `.cargo/config` or `.cargo/config.toml` in the source or build workspace and their ancestors. This includes a home-directory config when the home directory is an ancestor. The isolated `CARGO_HOME` skips the original Cargo home. [Cargo configuration lookup](https://doc.rust-lang.org/cargo/reference/config.html#hierarchical-structure)

Use trusted source, installed tools and receipts. Offline mode controls Cargo's dependency access. Rust source can still reference files outside the package at compile time, and the toolchain runs with the caller's OS permissions. The build provides no security sandbox.

## Offline TinyGo module builds (v0.5.0 experimental)

Select existing successful C/C++ and TinyGo installs for the same native host. Supported hosts are Windows x64, Linux x64 and ARM64, and macOS x64 and ARM64. Windows ARM64 rejects `go.mod` project commands because there is no native TinyGo selection for that host.

```sh
node cli.mjs --toolchain-root "<existing-install-run>" --tinygo-root "<existing-tinygo-run>" build-project examples/project-go/go.mod
node cli.mjs --selection-file "<combined-selection.json>" run-project examples/project-go/go.mod
```

The combined selection must contain `toolchainRoot` and `tinygoRoot`, as saved by full `setup.mjs` setup. The example uses two files in the root `main` package, the standard library's `fmt` package and a package under `internal/`.

- Pass `go.mod` explicitly. The module root must contain the one `main` package to build. It can import standard library packages supported by TinyGo and packages in the same module.
- Include one `module` directive with an unquoted ASCII path and one `go` directive with a `1.x` or `1.x.y` version supported by the selected toolchain. Use `//` comments on their own lines or after whitespace. Start each module path segment with a letter or digit. The supported characters within a segment are ASCII letters, digits, underscores, hyphens and dots.
- External module dependencies, additional directives such as `require`, `replace`, `exclude`, and `toolchain`, and root-level `go.sum`, `vendor`, `go.work` and `go.work.sum` are unsupported. The command accepts only the manifest path and WASMUP selection options.

WASMUP runs the selected TinyGo executable from the module root with the pinned Go and Binaryen from the TinyGo receipt. Go uses read-only module mode, disables module downloads and version-control tools, turns off Go workspace and user configuration, and keeps toolchain selection local. The build ignores inherited overrides and uses the selected TinyGo run's isolated caches. Temporary files and `main.wasm` go into a fresh directory in the C/C++ selection's workspace. Both install locations used for writes must be outside the source project. Use trusted source and tools.

## Trusted Zig projects (v0.6.0 experimental)

Select an existing C/C++ install and a host-matching Zig 0.17.1 install.

```sh
node cli.mjs --toolchain-root "<existing-install-run>" --zig-root "<existing-zig-run>" build-project examples/project-zig/build.zig
node cli.mjs --selection-file "<selection.json>" --zig-root "<existing-zig-run>" run-project examples/project-zig/build.zig
```

Use an explicit regular `build.zig` with no `build.zig.zon`. The script must
accept `-Dtarget=wasm32-wasi` and install one executable named `wasmup`
through Zig's standard install step. WASMUP uses a fresh prefix and passes
`--system` with an empty package directory to disable Zig's package fetching.
The script runs native code with your account's permissions and can access the
network or write files on its own. [Full Zig project contract and tests](ZIG-SETUP.md#build-and-run-a-trusted-zig-project)

## Trusted AssemblyScript projects (v0.7.0 experimental)

Select host-matching C/C++ and AssemblyScript installs. Use the native Node.js
path and version recorded by the AssemblyScript installer.

```sh
node cli.mjs --toolchain-root "<existing-install-run>" --as-root "<existing-as-run>" build-project examples/project-as/wasmup-as.json
node cli.mjs --selection-file "<selection.json>" --as-root "<existing-as-run>" run-project examples/project-as/wasmup-as.json
```

```json
{
  "version": 1,
  "entry": "assembly/main.ts"
}
```

The manifest has exactly these two fields. Use a literal path to an existing
regular lowercase `.ts` entry relative to the manifest directory. WASMUP
rejects absolute entries, traversal, duplicate or unknown keys, and symlink
or junction redirects in the manifest and entry paths. The sample uses a
relative import of `assembly/message.ts`.

The selected compiler receives a fresh, empty `asconfig.json` and the fixed
WASI compiler flags. It builds `main.wasm` in a new `project-as-*` directory
under the selected C/C++ workspace, outside the source project. Use trusted
AssemblyScript with self-contained relative imports. Custom configuration,
transforms and external dependencies are unsupported. The compiler resolves
imports with the caller's filesystem and network permissions. WASMUP does
not enforce the dependency graph or sandbox compilation. [AssemblyScript setup and project contract](AS-SETUP.md#build-and-run-a-trusted-project)

## Polyglot projects (v0.8.0 experimental)

Select successful host-matching C/C++, Rust, and TinyGo receipts. The C/C++
receipt provides Clang, the linker, Wasmtime, and the build workspace. A
combined selection file can specify all three roots using `toolchainRoot`,
`rustRoot`, and `tinygoRoot`. Native TinyGo is unavailable on Windows ARM64.
Native Windows x64 tests verified the three-module build and Wasmtime linking.

```sh
node cli.mjs --toolchain-root "<existing-install-run>" --rust-root "<existing-rust-run>" --tinygo-root "<existing-tinygo-run>" build-project examples/project-polyglot/wasmup-polyglot.json
node cli.mjs --selection-file "<combined-selection.json>" run-project examples/project-polyglot/wasmup-polyglot.json
node cli.mjs --selection-file "<combined-selection.json>" run-project examples/project-polyglot/wasmup-polyglot.json -- reject
```

The example builds a TinyGo WASI Preview 1 command that calls a freestanding
C function and a `no_std` Rust function. It prints `accepted: 19 + 23 = 42` and
exits 0 by default. The `reject` argument produces `rejected: 19 + -23 = -4`
and exit 2. Only polyglot `run-project` accepts guest arguments after `--`.

```json
{
  "version": 1,
  "cModule": "arithmetic",
  "cSource": "arithmetic.c",
  "cExport": { "name": "add_i32", "params": ["i32", "i32"], "results": ["i32"] },
  "rustModule": "validation",
  "rustSource": "validation.rs",
  "rustExport": { "name": "validate_total", "params": ["i32"], "results": ["i32"] },
  "commandModule": "command",
  "goMod": "command/go.mod",
  "goSource": "command/main.go"
}
```

- Use the exact filename `wasmup-polyglot.json`, numeric version 1, and all the
  fields shown. Unknown or duplicate keys are invalid at every level.
- Module names start with an ASCII letter or digit and use only ASCII letters,
  digits, hyphens, and underscores. They must be unique ignoring case, avoid
  Windows device names, and avoid `wasi` and prefixes `wasi_` and `wasi-`
  regardless of case. Names are case-sensitive in the Wasm import contract.
- Use existing regular files with exact spelling. Manifest source paths are
  relative to the manifest directory, use `/` separators, and allow no empty
  segments, `.`, `..`, symlinks, junctions, or hard links. C and Rust need one
  self-contained lowercase `.c` and `.rs` file each. The Go files must be
  named `go.mod` and `main.go` in the same directory.
- The Go module uses one `module` and one `go` directive and can import
  TinyGo-supported standard library packages. `go.sum`, `go.work`,
  `go.work.sum`, and `vendor` beside `go.mod` are rejected. The build stages
  only the four listed source files. Use trusted source and installed tools.
- Each library specifies one exported function using a C/Rust identifier
  other than `_start` or `_initialize`. The parameter list contains only
  `i32`, and the result list is empty or contains one `i32`. The command's
  two non-WASI imports must match the module names, export names, and
  signatures exactly. Both libraries must have zero imports and may also
  export their own memory. The command must export `_start` with no parameters
  or results, and any `wasi_snapshot_preview1` imports must be functions.

WASMUP uses fixed compiler flags and fresh per-build TinyGo caches with
module downloads disabled. It checks the compiled signatures before printing
the paths to all three artifacts. `build-project` ends there.
`run-project` starts the selected Wasmtime with both libraries preloaded and
returns the guest's status. An invalid manifest or toolchain selection exits
2 before a build directory is created. Compilation, contract validation, and
launcher errors exit 1. The interface uses core Wasm preloading and passes
scalar values only.

## Build output

Each `build-project` or `run-project` invocation uses a fresh `<existing-install-run>/workspace/project-*/` directory. Clang writes `<name>.wasm`, TinyGo and AssemblyScript write `main.wasm`, Cargo writes `target/wasm32-wasip1/debug/<name>.wasm`, and Zig installs `install/bin/wasmup.wasm` under that directory. Polyglot builds use a `project-polyglot-*` directory outside the source project with one `<module>.wasm` file for each of the three modules. The CLI validates the WebAssembly before printing the build summary. `run-project` builds fresh artifacts and executes the command with the selected Wasmtime. Previous artifacts are retained, and failed builds may leave their own directory for inspection.

The existing `build` and `run` commands continue to accept individual source files or, for `run`, a Wasm module.

## Tests

Run `node --test polyglot-project.test.mjs` for offline polyglot tests. For
the native integration test, set `WASMUP_TEST_TOOLCHAIN_ROOT`,
`WASMUP_TEST_RUST_ROOT`, and `WASMUP_TEST_TINYGO_ROOT` to existing successful
host-matching receipts and run `node --test polyglot-project.integration.test.mjs`.
The test skips if any variable is absent and fails if an explicit receipt
cannot be used.

Run `node --test assemblyscript-project.test.mjs` for offline AssemblyScript project tests. For the native integration test, set `WASMUP_TEST_TOOLCHAIN_ROOT` and `WASMUP_TEST_AS_ROOT` to successful host-matching runs and launch `node --test assemblyscript-project.integration.test.mjs` with the installer-recorded Node.

Run `node --test project-build.test.mjs cargo-project.test.mjs tinygo-project.test.mjs` for manifest and build validation. For real native tests, set `WASMUP_TEST_TOOLCHAIN_ROOT` to `toolchainRoot` from a successful host-matching `selection.json`. Set `WASMUP_TEST_RUST_ROOT` from `rustRoot` for Cargo and `WASMUP_TEST_TINYGO_ROOT` from `tinygoRoot` for TinyGo. Run `node --test project-build.integration.test.mjs`. Tests skip when a required variable is absent and fail if an explicit selection cannot be used. The native Windows ARM64 test in `windows-arm64.test.mjs` checks that both Go project commands reject a valid core selection.

Run `node --test cmake-project.test.mjs` for CMake input validation and mocked configure/build coverage. For the real sample, set `WASMUP_TEST_TOOLCHAIN_ROOT`, `WASMUP_CMAKE`, and `WASMUP_NINJA`, and run `node --test cmake-project.integration.test.mjs`. The real test skips when a required variable is absent. The separate [manual Ubuntu x64 workflow](.github/workflows/cmake-smoke.yml) uses runner-provided CMake and Ninja and the existing pinned Linux installer.

## Experimental Java projects

Use wasmup-java.json with a selected core toolchain and explicit Java compiler tools. See [Java preview](JAVA-EXPERIMENTAL.md) for manifest, commands and limitations.
