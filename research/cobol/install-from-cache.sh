#!/usr/bin/env bash
# Fresh build using verified local source cache and prepared UCRT64 / SDK.
set -euo pipefail
SECONDS=0
stage_start=0
stage() {
  printf "ELAPSED total=%ss previous_stage=%ss\n" "$SECONDS" "$((SECONDS-stage_start))"
  stage_start=$SECONDS
  echo "$1"
}
repo="$(cd "$(dirname "$0")/../.." && pwd)"
source "$repo/research/cobol/host-env.sh"
cache="$(cobol_path "${WASMUP_COBOL_CACHE:-$repo/.sandbox/cobol-feasibility-20261217}")"
work="$(mktemp -d "$repo/.sandbox/cobol-install.XXXXXXXX")"
echo "INSTALL_ROOT $work"
stage "[1/7] Verify source archives"
cd "$cache"
printf '%s\n' \
'3bb48af46ced4779facf41fdc2ee60e4ccb86eaa99d010b36685315df39c2ee2  gnucobol-3.2.tar.xz' \
'a3c2b80201b89e68616f4ad30bc66aee4927c3ce50e33929ca819d5c43538898  gmp-6.3.0.tar.xz' \
'2ef1067c16c97db930fd740cc9bc3d3ba9a583804ae5ac42cc3e8719e49e191e  libtool-2.6.2.tar.xz' | sha256sum -c -
stage "[2/7] Extract source archives"
for archive in gnucobol-3.2 gmp-6.3.0 libtool-2.6.2; do tar -xf "$archive.tar.xz" -C "$work"; done
export WASMUP_COBOL_WORK="$work"
stage "[3/7] Build native GnuCOBOL (may take several minutes; see host-build logs)"
mkdir "$work/host-build" "$work/host-prefix"
cd "$work/host-build"
CC="$COBOL_HOST_CC" CFLAGS='-O2 -pipe -fsigned-char -std=gnu11 -Wno-error=incompatible-pointer-types' ../gnucobol-3.2/configure $COBOL_HOST_FLAGS --prefix="$work/host-prefix" --without-db --without-curses --without-xml2 --without-json --disable-nls > configure.log 2>&1
make -j2 > make.log 2>&1
make install > install.log 2>&1
bash "$repo/research/cobol/native-fixtures.sh"
# Native include/library flags must not leak into the WASI cross-build.
unset CPPFLAGS LDFLAGS
stage "[4/7] Build WASI GMP"
bash "$repo/research/cobol/build-probe.sh" gmp
stage "[5/7] Build WASI Libtool"
bash "$repo/research/cobol/build-ltdl-probe.sh"
stage "[6/7] Build WASI COBOL runtime"
bash "$repo/research/cobol/build-libcob-v6.sh"
stage "[7/7] Verify Wasm and write receipt"
bash "$repo/research/cobol/build-linked.sh" "$work/hello.wasm" "$repo/research/cobol/hello.cob"
test "$("$(cobol_path "${WASMUP_COBOL_RUNTIME:-$repo/.toolchains/wasmtime/wasmtime-v50.0.1-x86_64-windows/wasmtime.exe}")" run "$work/hello.wasm" | tr -d '\r')" = 'WASMUP COBOL OK'
printf '{"schemaVersion":1,"host":"%s","gnucobol":"3.2","gmp":"6.3.0","libtool":"2.6.2","sdk":"34.0","runtime":"v6","verified":true}\n' "${WASMUP_COBOL_PROBE_HOST:-windows-x64}" > "$work/receipt.json"
printf "INSTALL_SECONDS %s\n" "$SECONDS"
echo COBOL_INSTALL_PASS
