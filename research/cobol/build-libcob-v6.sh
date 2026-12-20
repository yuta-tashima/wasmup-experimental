#!/usr/bin/env bash
# Gate after native cobc, guest GMP and guest libltdl pass.
set -euo pipefail
repo="$(cd "$(dirname "$0")/../.." && pwd)"
source "$repo/research/cobol/host-env.sh"
work="${WASMUP_COBOL_WORK:-$repo/.sandbox/cobol-feasibility-20261217}"
sdk="$(cobol_path "${WASMUP_COBOL_SDK:-$repo/.toolchains/wasi-sdk/wasi-sdk-34.0-x86_64-windows}")"
runtime="$(cobol_path "${WASMUP_COBOL_RUNTIME:-$repo/.toolchains/wasmtime/wasmtime-v50.0.1-x86_64-windows/wasmtime.exe}")"
test -f "$work/host-build/hello.c"
test -f "$work/host-build/decimal.c"
test -f "$work/gmp-prefix/lib/libgmp.a"
test -f "$work/ltdl-prefix/lib/libltdl.a"
cd "$work"
mkdir -p libcob-wasi-build-v6
cd libcob-wasi-build-v6
flags='--target=wasm32-wasip1 -O2 -ffunction-sections -fdata-sections -D_WASI_EMULATED_SIGNAL -D_WASI_EMULATED_GETPID -fwasm-exceptions -mllvm -wasm-enable-sjlj -mllvm -wasm-use-legacy-eh=false'
ac_cv_func_fcntl=no CC="$sdk/bin/clang${COBOL_EXE}" AR="$sdk/bin/llvm-ar${COBOL_EXE}" RANLIB="$sdk/bin/llvm-ranlib${COBOL_EXE}" NM="$sdk/bin/llvm-nm${COBOL_EXE}" CFLAGS="$flags -include $repo/research/cobol/wasi-compat-v5.h" CPPFLAGS="-I$work/gmp-prefix/include -I$work/ltdl-prefix/include" LDFLAGS="-L$work/gmp-prefix/lib -L$work/ltdl-prefix/lib" LIBS='-ldl -lwasi-emulated-signal -lwasi-emulated-getpid -lsetjmp' ../gnucobol-3.2/configure $COBOL_BUILD_FLAGS --host=wasm32-unknown-wasi --prefix=/usr/local --without-db --without-curses --without-xml2 --without-json --without-dl --disable-nls --disable-shared --enable-static > configure.log 2>&1
make -j2 -C libcob > make.log 2>&1
link_and_run() {
  local name="$1" expected="$2"
  "$sdk/bin/clang${COBOL_EXE}" $flags -I"$work/gnucobol-3.2" -I"$PWD" -I"$work/gmp-prefix/include" -I"$work/ltdl-prefix/include" "$work/host-build/$name.c" "$PWD/libcob/.libs/libcob.a" "$work/gmp-prefix/lib/libgmp.a" "$work/ltdl-prefix/lib/libltdl.a" -ldl -lwasi-emulated-signal -lwasi-emulated-getpid -lsetjmp -Wl,--gc-sections -o "$name.wasm"
  local output
  output="$("$runtime" run "$name.wasm" | tr -d '\r')"
  printf '%s: %s\n' "$name" "$output"
  test "$output" = "$expected"
}
link_and_run hello 'WASMUP COBOL OK'
link_and_run decimal '3703.69'
echo COBOL_WASI_OK
