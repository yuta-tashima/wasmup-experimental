# Standard Go experimental backend (v1.0.0-rc.6)

This is a **second Go compiler backend**, not a new language distinct from
TinyGo. Existing `.go` and `go.mod` behavior defaults to TinyGo. Standard Go
is explicit and uses upstream Go 1.27.4 without modifying or bundling it.

## Install only Go

Use a native 64-bit Python 3.12+ and Node.js on the target host. Run as an
ordinary user, with an existing C/C++/Wasmtime selection for execution.

```sh
# Windows: use py -3 rather than python where the Store alias is present.
python install-go.py --plan
python install-go.py --install
# Or reuse a previously downloaded official archive; no download and no copy.
python install-go.py --install --archive "<absolute path to pinned archive>"
```

The installer checks the host, official archive name, size and SHA-256,
reuses the existing bounded extraction/download helpers, and creates a new
ignored `.sandbox/go-standard-setup-*` directory. It does not install TinyGo.
A local archive is not modified. Failed runs are retained for diagnosis; the
installer does not recursively delete directories. The result receipt records
the relative SDK root (`tools/go/go`), version and hash.
The installer compiles a WASI smoke module; it does not claim runtime success.
Official pins: [official-pins-go.json](scripts/official-pins-go.json).

## Easy Setup

Standard Go is a separate optional choice from TinyGo; existing menu numbers
are preserved. Example plans/install commands:

```sh
node setup.mjs --plan-languages go
node setup.mjs --install-language go
node setup.mjs --install-languages c cpp go
node setup.mjs --selection-file "<ready common selection.json>" --with go "<retained Go run>" doctor
node setup.mjs --selection-file "<ready common selection.json>" --with go "<retained Go run>" run hello_go.go
```

Use an existing successful common selection (or select an existing common
run with `node setup.mjs --select-c-cpp "<common-run>"`).
The optional Go selection accepts a retained run or its `result.json` and
requires the matching host, version, pinned archive hash and fixed relative
SDK root. It does not persist a global Go default. For offline installation
use the direct installer with `--archive` above and then use its receipt.
Go alone does not trigger the TinyGo installer.

## Use standard Go explicitly

Let `<common-run>` be a successful existing WASI SDK/Wasmtime install run
and `<go-sdk>` the **absolute** extracted SDK directory containing `bin/go`
(or `bin/go.exe`) and `src` (not the installer run directory).
An existing trusted upstream Go 1.27.4 SDK can be used directly without
reinstalling. The CLI checks the exact version and host; for a manually
supplied SDK, the caller remains responsible for its provenance.

```sh
node cli.mjs --toolchain-root "<common-run>" --go-root "<go-sdk>" doctor
node cli.mjs --toolchain-root "<common-run>" --go-root "<go-sdk>" build hello_go.go
node cli.mjs --toolchain-root "<common-run>" --go-root "<go-sdk>" run hello_go.go
node cli.mjs --toolchain-root "<common-run>" --go-root "<go-sdk>" run-project examples/project-go/go.mod
node cli.mjs --toolchain-root "<common-run>" --go-root "<go-sdk>" run examples/standard_go.go --dir "<absolute examples/project-go>::/input" -- guest
```

For the last example, send a line of text to stdin. It reports JSON and
reads the explicitly mapped directory; without that permission it fails.
The selected Wasmtime propagates guest exit codes. A valid existing common
user selection may also be supplied using `--selection-file`.

The backend sets `GOOS=wasip1`, `GOARCH=wasm`, `CGO_ENABLED=0`,
`GOTOOLCHAIN=local`, and disables module/toolchain network downloads.
It uses `-trimpath`, strips debug information and disables VCS metadata.
Build output and versioned cache are retained inside the selected common
workspace. Dependency-free modules using the standard library and local
package imports are supported. The current conservative go.mod parser does
not accept require/replace/workspace/vendor dependencies. This is not
general Go package support, WASI Preview 2, or a Component Model backend.
Architecture-specific packages and host operating-system APIs may not work.

## Qualification status

| Native host | Exact Go SDK / CLI runtime | Normal-user installer and Easy Setup |
| --- | --- | --- |
| Windows x64 | PASS (CI and local) | PASS (local) |
| Windows ARM64 | PASS (CI) | not yet qualified |
| Linux x64 | PASS (CI) | PASS (CI) |
| Linux ARM64 | PASS (CI) | PASS (CI) |
| macOS x64 | PASS (CI) | PASS (CI) |
| macOS ARM64 | PASS (CI) | PASS (CI) |

The [corrected six-host native CI matrix](https://github.com/yuta-tashima/wasmup-experimental/actions/runs/50595071966)
passed on 2026-12-20 (code commit 06e9a3b). Hosted Windows CI validates
exact pinned SDK extraction and the explicit CLI/runtime integration only;
its actual normal-user Easy Setup receipt test is deliberately skipped.
The four POSIX jobs execute the ordinary-user installer and Easy Setup.
Windows x64 ordinary-user setup also passed locally. Native Windows ARM64
CLI qualification is independent of TinyGo. This is not a claim that
the ordinary-user installer has been tested on Windows ARM64, that WSL is
native Windows, or that all language backends work on all hosts.

Opt-in runtime test environment:
`WASMUP_STANDARD_GO_ROOT` and `WASMUP_STANDARD_GO_COMMON_ROOT` must
both point to absolute SDK/common run locations. Then run
`node --test go-standard.test.mjs go-standard.integration.test.mjs cli.test.mjs`.
`python test_install_go.py` checks pin alignment and safe archive input.
Without the environment, integration tests skip. Installed Go and generated
Wasm are not distributed by WASMUP. Preserve Go's [upstream license](https://go.dev/LICENSE)
and other notices; review component-specific terms before redistributing
linked outputs. Source-only MIT licensing of WASMUP is unchanged.

### Local evidence (2026-12-20)

- Official metadata matched all six pins, including Windows ARM64. Windows
  x64 reused an existing archive after verifying its exact SHA-256 and size.
- Independent installer: 15,659 archive entries, Go 1.27.4 native version,
  offline WASI smoke compilation, PASS receipt.
- Node Go/CLI/menu/language selection/Easy Setup tests with both opt-in
  native receipt environment variables enabled: **41 passed, 0 failed,
  0 skipped**. Python standalone installer tests: **3 passed, 0 failed**.
- Actual Easy Setup selected the existing successful common runtime and
  independent Go receipt. Doctor, local-module project, and argument/stdin/
  directory example each exited 0. Direct CLI guest error exit codes 7 and 8
  were preserved. Known checkout/SDK/user-profile paths were absent in tested
  Wasm outputs; this is not a guarantee about all user-generated artifacts.
- This is targeted regression coverage, not a full integration run for all
  existing languages or all hosts.
