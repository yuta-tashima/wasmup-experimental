#!/usr/bin/env bash
# CI-only portability helpers; release setup remains intentionally Windows x64.
case "$(uname -s)" in
  MSYS*|MINGW*|CLANG*) COBOL_EXE=.exe; cobol_path(){ cygpath -u "$1"; }; cobol_native_path(){ cygpath -w "$1"; } ;;
  Linux|Darwin) COBOL_EXE=; cobol_path(){ printf '%s\n' "$1"; }; cobol_native_path(){ printf '%s\n' "$1"; } ;;
  *) echo 'Unsupported host shell' >&2; exit 1 ;;
esac
COBOL_HOST_CC="${WASMUP_COBOL_HOST_CC:-gcc}"
COBOL_HOST_FLAGS=
COBOL_BUILD_FLAGS=
if [[ "${WASMUP_COBOL_PROBE_HOST:-}" == win32-arm64 ]]; then
  COBOL_HOST_FLAGS='--build=aarch64-w64-mingw32 --host=aarch64-w64-mingw32'
  COBOL_BUILD_FLAGS='--build=aarch64-w64-mingw32'
fi
