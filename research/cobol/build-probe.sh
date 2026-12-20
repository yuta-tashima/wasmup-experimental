#!/usr/bin/env bash
# Windows native UCRT64 host build + Windows WASI SDK. No WSL.
set -euo pipefail
repo="$(cd "$(dirname "$0")/../.." && pwd)"
source "$repo/research/cobol/host-env.sh"
work="${WASMUP_COBOL_WORK:-$repo/.sandbox/cobol-feasibility-20261217}"
sdk="$(cobol_path "${WASMUP_COBOL_SDK:-$repo/.toolchains/wasi-sdk/wasi-sdk-34.0-x86_64-windows}")"
mode="${1:-}"
cd "$work"
case "$mode" in
  host)
    mkdir -p host-build host-prefix
    cd host-build
    ../gnucobol-3.2/configure --prefix="$work/host-prefix" --without-db --without-curses --without-xml2 --without-json --disable-nls > configure.log 2>&1
    make -j2 > make.log 2>&1
    make install > install.log 2>&1
    export PATH="$work/host-prefix/bin:$PATH"
    export COB_CONFIG_DIR="$work/host-prefix/share/gnucobol/config"
    cobc -info > compiler-info.txt
    cobc -x -free -o hello.exe "$repo/research/cobol/hello.cob"
    test "$(./hello.exe | tr -d '\r')" = 'WASMUP COBOL OK'
    cobc -x -free -o decimal.exe "$repo/research/cobol/decimal.cob"
    test "$(./decimal.exe | tr -d '\r')" = '3703.69'
    cobc -C -x -free -o hello.c "$repo/research/cobol/hello.cob"
    cobc -C -x -free -o decimal.c "$repo/research/cobol/decimal.cob"
    echo HOST_OK
    ;;
  gmp)
    mkdir -p gmp-build-v2 gmp-prefix
    cd gmp-build-v2
    # WASI target; generic C arithmetic, no assembly or shared objects.
    CC="$sdk/bin/clang${COBOL_EXE}" AR="$sdk/bin/llvm-ar${COBOL_EXE}" RANLIB="$sdk/bin/llvm-ranlib${COBOL_EXE}" CC_FOR_BUILD="$COBOL_HOST_CC" CFLAGS='--target=wasm32-wasip1 -O2 -D_WASI_EMULATED_SIGNAL' LIBS='-lwasi-emulated-signal' ../gmp-6.3.0/configure $COBOL_BUILD_FLAGS --host=wasm32-unknown-wasi --prefix="$work/gmp-prefix" --disable-assembly --disable-shared --enable-static > configure.log 2>&1
    make -j2 > make.log 2>&1
    make install > install.log 2>&1
    "$sdk/bin/clang${COBOL_EXE}" --target=wasm32-wasip1 -I"$work/gmp-prefix/include" "$repo/research/cobol/gmp-probe.c" "$work/gmp-prefix/lib/libgmp.a" -lwasi-emulated-signal -o arithmetic.wasm
    result="$("$(cobol_path "${WASMUP_COBOL_RUNTIME:-$repo/.toolchains/wasmtime/wasmtime-v50.0.1-x86_64-windows/wasmtime.exe}")" run arithmetic.wasm | tr -d '\r')"
    test "$result" = '370369'
    echo GMP_WASI_OK
    ;;
  *) echo 'usage: build-probe.sh host|gmp' >&2; exit 2 ;;
esac
