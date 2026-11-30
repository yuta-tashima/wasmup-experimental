# TinyGo setup (Experimental)

See the unified quick start in README.md. This release supports single-file Go
programs and dependency-free module projects compiled with TinyGo to WASI Preview 1. Versions: TinyGo 0.44.0,
Go 1.27.4, Binaryen 133, Wasmtime 50.0.1.

Supported hosts are Windows x64, Linux x64/ARM64 and macOS x64/ARM64.
Windows ARM64 is core-only: no native TinyGo archive is available.

Separate installation on Windows x64: py -3 -B install-tinygo.py --install.
On Linux/macOS: python3 -B install-tinygo.py --install.
Replace --install with --plan for a read-only plan.
Use Node.js and Python 3.12+ on a native supported host, without elevation.
For retained successful runs, use:

    node setup.mjs --select <c-run> <rust-run> <tinygo-run>

Source the printed activation command, then run wasmup run hello_go.go.
The selected toolchain uses isolated Go and TinyGo caches. Windows uses
the upstream TinyGo directory-junction fallback via system cmd.exe; no
Developer Mode or administrative privilege change is requested. Go network
dependency downloads and automatic toolchain switching are disabled in selected
builds. This is not a sandbox for untrusted programs.

No binary distribution, automatic cleanup or relocation support. Keep
successful runs and preserve upstream notices. See [project builds](PROJECT-BUILDS.md) for the supported Go module subset.
External dependencies and consumer machine qualification remain outside the scope.
