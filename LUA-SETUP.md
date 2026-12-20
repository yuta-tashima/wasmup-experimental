# Experimental Lua (WASI Preview 1)

Lua 5.5.1 is the pinned upstream PUC-Rio implementation (MIT).
WASMUP embeds one Lua text source and builds the unmodified upstream C
sources using WASI SDK 34.0 and the existing Wasmtime 50.0.1 runtime.
This is a packaged interpreter, not an independent Lua-to-Wasm compiler.
Lua source is parsed at guest runtime; a syntax error can therefore pass
the Wasm build but fails when run. The module requires a runtime supporting
modern WebAssembly exception handling (used for Lua protected calls).

## Opt-in setup

With a ready common C/C++ installation and native Node.js/Python 3.12:

~~~sh
node setup.mjs --plan-languages c lua
node setup.mjs --install-language lua
node setup.mjs --with lua "<retained-lua-run>/result.json" doctor
node setup.mjs --with lua "<retained-lua-run>/result.json" run research/lua/hello.lua
node setup.mjs --with lua "<retained-lua-run>/result.json" run script.lua -- arg1 arg2
node setup.mjs --with lua "<retained-lua-run>/result.json" run script.lua --dir "host-folder::/data"
~~~

The installer fetches only the official 398,643-byte source archive and
verifies the pinned SHA-256 and all 59 extracted source-file hashes.
It does not install Lua globally or build a native interpreter; the common
WASI SDK and Wasmtime are required separately. The checkout-local receipt
uses relative source paths. Lua is built only when requested.

## Status and limitations

Windows x64 local qualification: 39 tests passed, none failed, one
unrelated existing optional fixture skipped (2026-12-20).
The [six-host native CI](https://github.com/yuta-tashima/wasmup-experimental/actions/runs/50627140824) passed on Windows x64/ARM64, Linux x64/ARM64 and macOS x64/ARM64: 236 passed, 0 failed, 4 intentional skips. Windows hosted runners qualified the source installer and explicit CLI; ordinary-user Easy Setup was exercised on four POSIX hosts and locally on Windows x64, not on Windows ARM64.
Basic computation, argument table and varargs, protected errors,
stdin/stdout/stderr, exit status, and explicitly mapped file access passed.
One Windows x64 guest compile took roughly 8 seconds; every build compiles
the Lua runtime, so times vary. No guest directory is mapped by default.
Lua source size is limited to 8 MiB; plain text scripts only, no project
packaging, native C modules, interactive REPL or bytecode input.
The supplied WASI compatibility adapter returns unsupported for shell
execution and temporary-file creation; the process clock is emulated as
a wall clock. The remaining standard-library surface is not fully tested.
An exact Lua MIT copyright/permission notice is kept in each output
module's wasmup.lua.license custom section and LUA-LICENSE.txt companion.
Keep the notice with redistributed output, including if custom sections
are stripped; other linked runtime notices and conditions remain separate.

Official upstream: https://www.lua.org/download.html
and https://www.lua.org/license.html.
