# WASMUP Java preview (v1.0.0-rc.2 candidate)

Based on public v1.0.0-rc.1. Adds an opt-in Java adapter for a separate V19 Java WASM Compiler source checkout. No Java runtime or JavaScript host is required to execute the resulting Wasm command. Existing WASI runtime is unchanged.

Windows x64 acceptance: 50/50 tests, no skips, including seven Java test groups and existing CLI/runtime tests. Tested with the source-only compiler candidate (98e0830), JDK 21, Binaryen 133 and existing Wasmtime 50.0.1 toolchain receipt. Actual local minimal-json 0.9.5 JAR scalar example passed. No claim of full Java SE compatibility, Linux/macOS qualification, automatic installation, or Maven/Gradle support. Existing language full native smoke and complete project test suite are separate checks. Source-only candidate; no release or public push performed.
