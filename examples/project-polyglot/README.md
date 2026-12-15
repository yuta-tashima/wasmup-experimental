# WASMUP Polyglot Example

A single WASI Preview 1 application, written in three languages.
Go orchestrates a C arithmetic function and a Rust validation function.

Requires [WASMUP v0.8.0 Experimental](https://github.com/yuta-tashima/wasmup-experimental/releases/tag/v0.8.0),
with successful native C/C++, Rust and TinyGo setup and activation.
After activating that environment, from this project's root:

~~~sh
wasmup build-project wasmup-polyglot.json
wasmup run-project wasmup-polyglot.json
wasmup run-project wasmup-polyglot.json -- reject
~~~

Expected: accepted: 19 + 23 = 42 (exit 0), or
rejected: 19 + -23 = -4 (exit 2). No network dependencies.
Native Windows ARM64 is unsupported for TinyGo.
See the [WASMUP project contract](https://github.com/yuta-tashima/wasmup-experimental/blob/v0.8.0/PROJECT-BUILDS.md#polyglot-projects-v080-experimental) for the exact scalar-only ABI limitations.
This is core Wasm preloading, not the Component Model.

Source only; trusted inputs are required. MIT license.
