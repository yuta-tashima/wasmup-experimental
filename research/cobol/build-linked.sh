#!/usr/bin/env bash
set -euo pipefail
repo="$(cd "$(dirname "$0")/../.." && pwd)"
source "$repo/research/cobol/host-env.sh"
work="${WASMUP_COBOL_WORK:-$repo/.sandbox/cobol-feasibility-20261217}"
work="$(cobol_path "$work")"
sdk="$(cobol_path "${WASMUP_COBOL_SDK:-$repo/.toolchains/wasi-sdk/wasi-sdk-34.0-x86_64-windows}")"
runtime="$(cobol_path "${WASMUP_COBOL_RUNTIME:-$repo/.toolchains/wasmtime/wasmtime-v50.0.1-x86_64-windows/wasmtime.exe}")"
build="$work/libcob-wasi-build-v6"
export PATH="$work/host-prefix/bin:$PATH"
if [[ -z "$COBOL_EXE" ]]; then
  export LD_LIBRARY_PATH="$work/host-prefix/lib:${LD_LIBRARY_PATH:-}"
  export DYLD_LIBRARY_PATH="$work/host-prefix/lib:${DYLD_LIBRARY_PATH:-}"
fi
export COB_CONFIG_DIR="$(cobol_native_path "$work/host-prefix/share/gnucobol/config")"
if (( $# < 2 )); then echo "usage: build-linked.sh OUTPUT MAIN [MODULE...]" >&2; exit 2; fi
out="$(realpath -m "$1")"; shift
sources=()
for file in "$@"; do sources+=("$(realpath "$file")"); done
mkdir -p "$work/linked-builds"
scratch="$(mktemp -d "$work/linked-builds/build.XXXXXXXX")"
cd "$scratch"
export WASMUP_TYPED_CALLS=1
modules=()
adapted=()
i=0
for file in "${sources[@]}"; do
 mode=-m; if (( i == 0 )); then mode=-x; fi
 cp "$file" "unit$i.cob"
 cobc -C "$mode" -free -o "unit$i.c" "unit$i.cob"
 modules+=("unit$i.c")
 "$(cobol_path "$WASMUP_NODE")" "$repo/research/cobol/adapt-cancel.mjs" "unit$i.c" "unit$i-auto.c"
 adapted+=("unit$i-auto.c")
 i=$((i+1))
done
sed -E 's/\(\*cancel_func\)[[:space:]]*\(const int, void \*, void \*, void \*, void \*\)/(*cancel_func)(const int)/g' "$work/gnucobol-3.2/libcob/call.c" | sed -E ':a;N;$!ba;s/cancel_func \(-1, NULL, NULL, NULL,[[:space:]]*NULL\)/cancel_func (-1)/g' > call-wasi.c
"$(cobol_path "$WASMUP_NODE")" "$repo/research/cobol/registry.mjs" call-wasi.c "${modules[@]}"
"$sdk/bin/clang${COBOL_EXE}" --target=wasm32-wasip1 -O2 -D_WASI_EMULATED_SIGNAL -D_WASI_EMULATED_GETPID -fwasm-exceptions -mllvm -wasm-enable-sjlj -mllvm -wasm-use-legacy-eh=false -include "$repo/research/cobol/wasi-compat-v5.h" -DHAVE_CONFIG_H -I"$build" -I"$work/gnucobol-3.2" -I"$work/gnucobol-3.2/libcob" -I"$work/gmp-prefix/include" -I"$work/ltdl-prefix/include" -c call-wasi.c -o call-wasi.o
"$sdk/bin/clang${COBOL_EXE}" --target=wasm32-wasip1 -O2 -fwasm-exceptions -mllvm -wasm-enable-sjlj -mllvm -wasm-use-legacy-eh=false -I"$work/gnucobol-3.2" -I"$build" -I"$work/gmp-prefix/include" -I"$work/ltdl-prefix/include" "${adapted[@]}" call-wasi.o "$build/libcob/.libs/libcob.a" "$work/gmp-prefix/lib/libgmp.a" "$work/ltdl-prefix/lib/libltdl.a" -ldl -lwasi-emulated-signal -lwasi-emulated-getpid -lsetjmp -Wl,--gc-sections -o result.wasm
mkdir -p "$(dirname "$out")"
cp result.wasm "$out"
echo "BUILD_SCRATCH $scratch"
echo "BUILD_OK $out"