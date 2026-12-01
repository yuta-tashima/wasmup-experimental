# AssemblyScript setup in WASMUP v0.7.0 experimental

AssemblyScript is available through an opt-in installer and explicit CLI
selection for WASI Preview 1. Build a single `.ts` entry file directly or
select the entry for a self-contained project with `wasmup-as.json`.

## Read-only plan

Run from the checkout with native 64-bit Python 3.12. The plan validates the
checked-in manifests and prints JSON with the host, exact package versions,
tarball URLs, SHA-512 integrity values, prerequisites, and destination pattern.
It requires no Node.js, npm, network access, or filesystem writes.

~~~powershell
py -3.12 -I -B .\install-assemblyscript.py --plan
py -3.12 -I -B .\install-assemblyscript.py --plan --host win32/x64
~~~

The plan accepts x64 and ARM64 for Windows (`win32`), Linux (`linux`) and
macOS (`darwin`). With `--host`, it can describe a different host. Installation
always detects the native host. The upstream package probe used Windows x64,
Node.js 24.19.0, and npm 11.17.0. The final standalone installer also passed
fresh installation and Wasmtime 50.0.1 execution on Windows x64, with exit
code 0. See the qualification status in README.md. Native Windows ARM64 remains unqualified.

## Opt-in native install

Use a standard, unelevated account and a trusted local checkout, with native
Node.js >=20 and a trusted existing npm >=10. Pass absolute paths to the real
Node executable and npm's `npm-cli.js`. Both paths must use ordinary
directories and files. The example uses the layout of a standard Windows
Node.js installation.

~~~powershell
$node = 'C:\Program Files\nodejs\node.exe'
$npmCli = 'C:\Program Files\nodejs\node_modules\npm\bin\npm-cli.js'
py -3.12 -I -B .\install-assemblyscript.py --install --node $node --npm-cli $npmCli
~~~

On Linux or macOS, use `python3 -I -B ./install-assemblyscript.py` with the
same options and the absolute paths on that host. On POSIX, checkout ancestors
must be free of group and other write permissions, and `.sandbox` must be
user-owned with mode `0700`. On Windows, use a checkout whose ACLs prevent
untrusted users from modifying the checkout or run directory. The installer
checks the checkout path and `.sandbox` for links and reparse points before
creating the run.

Each install creates and prints a unique `.sandbox/assemblyscript-setup-*`
directory. It copies the validated manifests into a local npm project and uses
`npm ci --ignore-scripts --no-audit --no-fund` with the public npm registry,
a fresh local cache, and blank project, user, and global npm configuration.
Node and npm run with a minimal environment, an empty PATH, and local home,
cache, configuration, and temporary directories. The installer disables npm
bin shims and invokes `asc.js` by its absolute path.

The lockfile pins every installed package. Binaryen
`131.0.0-nightly.20260721` is the exact nightly dependency selected upstream
by AssemblyScript `0.28.21`. The lock and root manifest also select
`long@5.3.2`, which satisfies AssemblyScript's upstream dependency range.
The URLs and integrity values come from npm registry metadata. npm checks the
tarballs against the SHA-512 SRI values during installation. The installer
verifies the three installed package names and versions and rejects links,
unexpected packages, and nested `node_modules`. [Checked-in lockfile](scripts/assemblyscript-toolchain/package-lock.json), [upstream manifest](https://github.com/AssemblyScript/assemblyscript/blob/v0.28.21/package.json), [npm ci](https://docs.npmjs.com/cli/v11/commands/npm-ci/)

The trust boundary includes the checkout, the supplied Python, Node and npm
installations, npm's tarball verification and extraction, and the pinned
AssemblyScript compiler and dependencies. Running `asc.js` executes that
pinned code with the account's permissions. Local paths and a reduced
environment isolate settings. The compiler process retains the account's
filesystem and network access. Treat retained runs as trusted local artifacts.

## Smoke build and receipt

The installer checks for `Version 0.28.21` from the installed compiler, then
compiles a copy of the smoke source in a fresh directory with an explicit
empty `asconfig.json`. It supplies these arguments to `asc.js`. [Smoke source](hello_as.ts)

~~~text
<absolute hello_as.ts> --outFile <absolute hello.wasm> --config <absolute asconfig.json> --runtime stub --use abort= --exportStart _start
~~~

The source uses AssemblyScript's memory primitives to pass a UTF-8 iovec to
WASI Preview 1 `fd_write` on stdout. The stub runtime, empty abort alias and
exported `_start` keep the host ABI explicit. Node.js runs the compiler.
The guest follows the AssemblyScript and WASI source contract illustrated by
the smoke file. Arbitrary TypeScript and Node.js APIs are outside that
contract. [AssemblyScript compiler options](https://www.assemblyscript.org/compiler.html#compiler-options)

An install run writes `result.json`. `PASS` requires the exact compiler
version and a fresh `smoke/hello.wasm` that Node validates as WebAssembly.
The module must import only the function `wasi_snapshot_preview1.fd_write`
and export the memory `memory` and function `_start`. The receipt records the
absolute compiler and module paths on success. A failure after run creation
records `FAIL` with the error.

## Select, build, and run

Use the same native Node.js executable path and exact Node version recorded
by the AssemblyScript installer. If Node moves or changes version, create a
fresh AssemblyScript install with that Node. Use an existing successful C/C++
install for the same host to supply the workspace and Wasmtime.

~~~powershell
$node = 'C:\Program Files\nodejs\node.exe'
$cRun = '<retained C/C++ run directory>'
$asRun = '<retained AssemblyScript run directory>'
& $node .\cli.mjs --toolchain-root $cRun --as-root $asRun doctor
& $node .\cli.mjs --toolchain-root $cRun --as-root $asRun build .\hello_as.ts
& $node .\cli.mjs --toolchain-root $cRun --as-root $asRun run .\hello_as.ts
~~~

You can use `--selection-file <selection.json>` for the C/C++ selection. In an
activated session, use `wasmup --as-root $asRun run .\hello_as.ts` with the
same Node requirement. Supply `--as-root` on each AssemblyScript invocation.
`doctor` reports AssemblyScript and probes the compiler version only when
you pass that option.

The CLI checks the receipt against the checked-in pins and matches the
retained manifests and installed package names and versions. It runs the
expected `toolchain/node_modules/assemblyscript/bin/asc.js` by absolute path
with the current Node executable. npm is only needed during installation.
Keep both receipts and their original run directories in place. Select
trusted, unmodified local installs. The integrity fields record npm's
installation-time tarball verification.

Each `build` or `run` starts a fresh `<C/C++ run>/workspace/as-*` directory
with an empty `asconfig.json` and the smoke compiler flags above. The compiler
uses an empty `PATH`, private home, cache and temporary directories, and a
minimal environment that excludes `NODE_OPTIONS`, `NODE_PATH`, and npm
configuration. Successful builds print `Built: <absolute-module-path>` after
checking the module's `memory` and `_start` exports and allowing only WASI
Preview 1 function imports. `run` then executes the output with the selected
Wasmtime and returns the guest's exit status. The example prints `Hello from
AssemblyScript WASMUP` and exits with status 0. Source files and earlier
outputs are preserved.

## Build and run a trusted project

Use the same Node executable and retained install selections as above.

~~~powershell
& $node .\cli.mjs --toolchain-root $cRun --as-root $asRun build-project .\examples\project-as\wasmup-as.json
& $node .\cli.mjs --selection-file '<selection.json>' --as-root $asRun run-project .\examples\project-as\wasmup-as.json
~~~

Pass the exact manifest filename explicitly. The UTF-8 JSON object must
contain exactly `"version": 1` and one `"entry"` string, such as
`"assembly/main.ts"`. The entry is a literal path relative to the manifest
directory and must refer to an existing regular file with a lowercase `.ts`
extension. Either slash style works. Absolute entries, traversal, unknown
and duplicate keys, and symlink or junction redirects in the manifest or
entry path are rejected. The example imports `./message` and prints
`Hello from a WASMUP AssemblyScript project`. [Example manifest](examples/project-as/wasmup-as.json)

Each invocation writes `main.wasm` to a fresh
`<C/C++ run>/workspace/project-as-*` directory outside the project. It uses
the same explicit empty `asconfig.json`, compiler options, WASI validation
and selected Wasmtime as a single-file build. Source-side configuration is
ignored and source files and earlier artifacts are preserved. Invalid
manifests and selections fail before creating a build directory. A compiler
failure returns its exit status, and `run-project` returns the guest's exit
status after a successful build.

Use trusted, self-contained AssemblyScript sources with relative imports.
Custom compiler configuration, transforms, external dependencies, general
TypeScript applications and Node.js APIs are outside the supported contract.
WASMUP uses the compiler's normal import resolver and does not audit the
dependency graph. The compiler retains your account's filesystem and network
access. The manifest path checks and reduced environment provide no
filesystem or network sandbox.

## Tests

~~~powershell
py -3.12 -B -m unittest -v test_install_assemblyscript
& $node --test .\assemblyscript-single-file.test.mjs .\assemblyscript-project.test.mjs
~~~

The offline tests use temporary fixture runs and mock compiler invocations.
To run the native CLI integration tests, set both variables to existing
successful native installs and use the installer-recorded Node executable.

~~~powershell
$env:WASMUP_TEST_AS_ROOT = $asRun
$env:WASMUP_TEST_TOOLCHAIN_ROOT = $cRun
& $node --test --test-concurrency=1 .\assemblyscript-single-file.integration.test.mjs .\assemblyscript-project.integration.test.mjs
~~~
