# TinyGo setup (v0.3.0 development)

Single-file Go programs targeting WASI Preview 1 through TinyGo 0.44.0,
Go 1.27.4, Binaryen 133 and Wasmtime 50.0.1.

## Unified setup
Run from a trusted, user-owned checkout on native Windows x64, Linux x64
or macOS arm64 with Node.js and Python 3.12+ (Windows: py launcher).
Do not elevate. Several GiB of free storage and HTTPS access are required.

```sh
node setup.mjs --plan
node setup.mjs --install
```

Source the activation command printed by setup, then:

```sh
wasmup doctor
wasmup run hello_go.go
```

For C/C++/Rust without TinyGo, use --plan-core and --install-core.
To reuse successful installations, use
`node setup.mjs --select <c-run> <rust-run> <tinygo-run>`.
The two-root selection remains compatible with v0.2.0.

Each install keeps a separate retained run. The installer verifies official
SHA256 pins and rejects unsafe archive entries. The combined smoke executes
all four languages and verifies cache location and preserved artifacts before
saving a selection. No persistent PATH or shell profile edits.
TinyGo's Windows child environment includes the system command directory for
the upstream junction fallback; no administrator or Developer Mode change.
Go downloads and automatic toolchain switching are disabled for selected builds.

Starting with v0.9, TinyGo downloads on native Windows x64 require the inbox
System32 `curl.exe` with Schannel's default Windows trust. Full setup checks it
locally before any downloads. The standalone TinyGo installer checks it before
starting its run. TinyGo uses HTTPS for the pinned URLs and their redirects.
On a prerequisite failure, check inbox curl locally with
`& "$env:SystemRoot\System32\curl.exe" --disable --version` in PowerShell and
look for `Schannel`. On a transfer failure, check the named archive and error
detail in the retained run's `result.json`. For HTTP, TLS or timeout errors,
confirm that the pinned host and its HTTPS redirects are reachable and trusted
in your Windows environment before retrying.

## Qualification

Development commit 984e11f passed native Windows Server 2022, Ubuntu 24.04
x64 and macOS 15 arm64 CI (run 46322544674): 56 Node tests passed, 1 skipped,
0 failed; 12 Python offline tests passed. The four-language smoke and saved
activation succeeded on all three. This is evidence for separate installers,
not the later one-command install path. The latter requires fresh CI.

For the v0.5.0 development workflow, see [offline TinyGo module builds](PROJECT-BUILDS.md#offline-tinygo-module-builds-v050-development).
Consumer machines, external dependencies, and WASI Preview 2/3 remain
unqualified. Use only trusted input and tools. Source-only publication requires
a separate review of notices, data and exact candidate files.
