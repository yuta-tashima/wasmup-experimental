#!/usr/bin/env bash
# Use installed native cobc as translator, and invoke native GCC directly.
# This avoids MSYS path strings baked into cobc's default compiler command.
set -euo pipefail
repo="$(cd "$(dirname "$0")/../.." && pwd)"
source "$repo/research/cobol/host-env.sh"
work="${WASMUP_COBOL_WORK:-$repo/.sandbox/cobol-feasibility-20261217}"
cd "$work/host-build"
export PATH="$work/host-prefix/bin:$PATH"
if [[ -z "$COBOL_EXE" ]]; then
  export LD_LIBRARY_PATH="$work/host-prefix/lib:${LD_LIBRARY_PATH:-}"
  export DYLD_LIBRARY_PATH="$work/host-prefix/lib:${DYLD_LIBRARY_PATH:-}"
fi
export COB_CONFIG_DIR="$(cobol_native_path "$work/host-prefix/share/gnucobol/config")"
cobc -info > compiler-info.txt
for item in hello decimal; do
  cobc -C -x -free -o "$item.c" "$repo/research/cobol/$item.cob"
  native_link=()
  if [[ -z "$COBOL_EXE" ]]; then native_link=(-Wl,-rpath,"$work/host-prefix/lib"); fi
  "$COBOL_HOST_CC" ${CPPFLAGS:-} -std=gnu11 -I"$work/host-prefix/include" "$item.c" -L"$work/host-prefix/lib" -lcob ${native_link[@]+"${native_link[@]}"} -o "$item${COBOL_EXE}"
  output="$(./"$item${COBOL_EXE}" | tr -d '\r')"
  printf '%s: %s\n' "$item" "$output"
  if [ "$item" = hello ]; then
    test "$output" = 'WASMUP COBOL OK'
  else
    test "$output" = '3703.69'
  fi
done
echo HOST_OK
