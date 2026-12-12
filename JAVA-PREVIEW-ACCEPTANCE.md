# WASMUP Java preview (v1.0.0-rc.2 candidate)

Based on public v1.0.0-rc.1. Adds an opt-in Java adapter for a separate V19 Java WASM Compiler source checkout. No Java runtime or JavaScript host is required to execute the resulting Wasm command. Existing WASI runtime is unchanged.

Windows x64 acceptance: 50/50 tests, no skips, including seven Java test groups and existing CLI/runtime tests. Tested with the source-only compiler candidate (98e0830), JDK 21, Binaryen 133 and existing Wasmtime 50.0.1 toolchain receipt. Actual local minimal-json 0.9.5 JAR scalar example passed. No claim of full Java SE compatibility, Linux/macOS qualification, automatic installation, or Maven/Gradle support. Existing language full native smoke and complete project test suite are separate checks. Source-only candidate; no release or public push performed.

## Existing six-language native regression (2026-12-13 JST)

Tested the public-based rc.2 candidate fc98c8b on Windows x64 with existing verified toolchain receipts. Adapted the previous native Hello verifier to import modules from this checkout, retaining generated scratch artifacts instead of recursively deleting them.

C, C++, Rust, TinyGo, Zig and AssemblyScript each passed all four checks: actual build, direct Wasmtime execution, pinned Runtime API with inherited streams, and pinned Runtime API with captured output and restricted controls. Receipt validation, scratch creation and scratch isolation also passed. Total 27 PASS, 0 FAIL, 0 SKIP; exit code 0, 49.65 seconds.

Together with the earlier 50 CLI/runtime/Java tests, this verifies the focused native regression scope. The full historical test suite, fresh OS installation and cross-platform Java qualification have not been rerun. No public push or release performed.
