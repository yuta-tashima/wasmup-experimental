#!/usr/bin/env bash
# Second gate: try upstream libltdl static loader; no fake dlopen implementation.
set -euo pipefail
repo="$(cd "$(dirname "$0")/../.." && pwd)"
source "$repo/research/cobol/host-env.sh"
work="${WASMUP_COBOL_WORK:-$repo/.sandbox/cobol-feasibility-20261217}"
sdk="$(cobol_path "${WASMUP_COBOL_SDK:-$repo/.toolchains/wasi-sdk/wasi-sdk-34.0-x86_64-windows}")"
cd "$work"
mkdir -p ltdl-build ltdl-prefix
cd ltdl-build
CC="$sdk/bin/clang${COBOL_EXE}" AR="$sdk/bin/llvm-ar${COBOL_EXE}" RANLIB="$sdk/bin/llvm-ranlib${COBOL_EXE}" NM="$sdk/bin/llvm-nm${COBOL_EXE}" CFLAGS='--target=wasm32-wasip1 -O2' ../libtool-2.6.2/libltdl/configure $COBOL_BUILD_FLAGS --host=wasm32-unknown-wasi --prefix="$work/ltdl-prefix" --disable-shared --enable-static --enable-ltdl-install > configure.log 2>&1
make -j2 > make.log 2>&1
make install > install.log 2>&1
"$sdk/bin/clang${COBOL_EXE}" --target=wasm32-wasip1 -I"$work/ltdl-prefix/include" "$repo/research/cobol/ltdl-probe.c" "$work/ltdl-prefix/lib/libltdl.a" -ldl -o loader.wasm
result="$("$(cobol_path "${WASMUP_COBOL_RUNTIME:-$repo/.toolchains/wasmtime/wasmtime-v50.0.1-x86_64-windows/wasmtime.exe}")" run loader.wasm | tr -d '\r')"
test "$result" = 'LTDL OK'
echo LTDL_WASI_OK
