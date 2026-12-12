# Experimental Java adapter (V20)

This experimental adapter adds Java source and project builds to the existing CLI without changing the WASI runtime. It is an opt-in trusted-source experiment, not full Java support.

## Prerequisites
- Existing successful native C/C++ WASMUP toolchain receipt, selected with --toolchain-root or --selection-file.
- Node.js 24 (tested 24.19.0), JDK 21 (javac and java), Binaryen 133 wasm-as, Wasmtime 50.0.1 (from the core receipt).
- A trusted, separate [Java WASM Compiler v0.1.0-alpha.1](https://github.com/yuta-tashima/java-wasm-compiler-experimental/releases/tag/v0.1.0-alpha.1) checkout (V19). Clone with git clone --branch v0.1.0-alpha.1 https://github.com/yuta-tashima/java-wasm-compiler-experimental.git. The adapter checks the expected compiler entry filename and tool versions, not the checkout's Git hash; the operator must select the intended revision. The compiler is not vendored or downloaded.

Set absolute local paths in the invoking process environment (PowerShell example):

    $env:WASMUP_JAVA_HOME = 'C:\path\to\jdk-21'
    $env:WASMUP_JAVA_COMPILER_ROOT = 'C:\path\to\java-wasm-compiler'
    $env:WASMUP_WASM_AS = 'C:\path\to\wasm-as.exe'
    node cli.mjs --toolchain-root $core build Hello.java
    node cli.mjs --toolchain-root $core run Hello.java -- 'guest argument'
    node cli.mjs --toolchain-root $core build-project examples/project-java/wasmup-java.json
    node cli.mjs --toolchain-root $core run-project examples/project-java/wasmup-java.json -- '日本語'

For a single file, the filename must match an unqualified ASCII public main class. Use a project manifest for a package or dependencies.

## Manifest version 1

    {
      "version": 1,
      "name": "hello-java",
      "sources": ["src/Main.java", "src/Message.java"],
      "mainClass": "demo.Main",
      "dependencies": ["lib/local.jar"]
    }

All paths are literal local paths relative to the manifest; dependencies are optional and default to an empty array. Source/JAR paths must resolve to regular files and cannot traverse outside the root or use redirected paths. Duplicate keys, duplicate files, unknown fields and flags are rejected. No package manager resolution, downloads or build hooks. Annotation processing and implicit source compilation are disabled. Trusted javac and the compiler still execute with caller OS permissions; this is not a build sandbox.

Each build creates a fresh project-java-* directory in the selected core receipt's workspace, outside the source project. javac produces Java 21 classfiles, V19 produces WAT, and wasm-as emits a Wasm binary. The adapter validates the binary, command exports and permitted WASI Preview 1 imports. It prints Built only after validation. Generated classfiles, WAT, binary and helper files are retained locally. Run uses the existing runSelectedWasi path, with literal guest arguments after -- and no preopens. The existing pinned/restricted runWasiModule API works on the generated binary. No Java VM or JS runtime is needed to execute the resulting Wasm.

## Scope
Windows x64 tested only. Java class libraries are incomplete; minimal-json scalar paths and selected Commons Math cases are verified, not general JSON/CSV parsing or Gson. See the compiler preview documentation for semantic and memory limits. No Java installer, Easy Setup, selection-file Java receipt, doctor integration, Maven/Gradle support, filesystem preopen control, cross-platform guarantee. Existing C/C++, Rust, TinyGo, Zig and AssemblyScript selection and runtime paths are unchanged.

## Tests
Set the above variables and WASMUP_TEST_TOOLCHAIN_ROOT to a successful receipt, and optionally WASMUP_TEST_MINIMAL_JSON_JAR to the original minimal-json 0.9.5 JAR. Run node --test java-project.test.mjs cli.test.mjs runtime.test.mjs.
