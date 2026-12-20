#!/usr/bin/env bash
# Use installed native cobc as translator, and invoke native GCC directly.
# This avoids MSYS path strings baked into cobc's default compiler command.
set -euo pipefail
repo="$(cd "$(dirname "$0")/../.." && pwd)"
work="${WASMUP_COBOL_WORK:-$repo/.sandbox/cobol-feasibility-20261217}"
cd "$work/host-build"
export PATH="$work/host-prefix/bin:$PATH"
export COB_CONFIG_DIR="$(cygpath -w "$work/host-prefix/share/gnucobol/config")"
cobc -info > compiler-info.txt
for item in hello decimal; do
  cobc -C -x -free -o "$item.c" "$repo/research/cobol/$item.cob"
  gcc -std=gnu11 -I"$work/host-prefix/include" "$item.c" -L"$work/host-prefix/lib" -lcob -o "$item.exe"
  output="$(./"$item.exe" | tr -d '\r')"
  printf '%s: %s\n' "$item" "$output"
  if [ "$item" = hello ]; then
    test "$output" = 'WASMUP COBOL OK'
  else
    test "$output" = '3703.69'
  fi
done
echo HOST_OK
