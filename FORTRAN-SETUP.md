# Experimental Fortran CLI (qualification candidate)

Fortran -> LFortran 0.71.0 `--show-wat` -> Binaryen 133 `wasm-as` ->
WASI Preview 1 command -> Wasmtime 50.0.1.

This is an opt-in backend for single lowercase `.f90` (free form) and
`.f` (fixed form) source files. Native Windows x64 is qualified for this
narrow scope. Other host packages exist but no cross-host qualification
is claimed. Windows ARM64 has no native LFortran 0.71.0 conda-forge
package in the checked upstream metadata and is intentionally rejected.

## Selectable native installation (Windows x64 qualified, POSIX candidates)

Use native Node.js and Python 3.12 as a standard user. Linux candidates require
glibc 2.28 or later (2.x); macOS candidates require macOS 13 or later.
The installer downloads only the pinned upstream Fortran tools; the common WASI
SDK/Wasmtime must be selected separately. No global PATH or Conda
installation is changed.

| Native host | Locked packages (excludes micromamba/Binaryen) | Archive size | Status |
| --- | ---: | ---: | --- |
| Windows x64 | 15 | 163 MB | local fresh HTTPS and cache installation passed |
| Linux x64 | 1 | 211 MB | candidate, dependency solve only |
| Linux ARM64 | 1 | 212 MB | candidate, dependency solve only |
| macOS x64 | 13 | 83 MB | candidate, dependency solve only |
| macOS ARM64 | 13 | 76 MB | candidate, dependency solve only |
| Windows ARM64 | - | - | excluded |

Installed disk usage is higher because downloads, isolated package storage
and the installed environment are retained. POSIX menu entries are
qualification candidates, not a claim of native functional support.

```sh
node setup.mjs --plan-languages fortran
node setup.mjs --install-language fortran
node setup.mjs --selection-file "<selection.json>" --with fortran "<retained-run>" doctor
node setup.mjs --selection-file "<selection.json>" --with fortran "<retained-run>" run research/fortran/hello.f90
```

Alternatively, to reuse a complete set of the pinned original archives
without downloading, supply one or more absolute cache directories:

```powershell
py -3.12 -B install-fortran.py --install --archive-directory "C:\path\to\cached-archives"
```

The bootstrap, all host-specific locked conda-forge packages and the standalone
Binaryen archive are checked against exact sizes and SHA-256 pins.
Micromamba installs the complete explicit lock offline in a fresh
private run directory; upstream package link scripts may run with
ordinary-user permissions. A relative-path result.json records compiler
and assembler locations and the lock digest. The installer checks the
versions and validates a generated core Wasm command. The CLI then
runs it through the separately selected Wasmtime.

A new local ordinary-user installation from retained original archives
passed, including Easy Setup doctor, Hello World and integer array sum
(55). Subsequently the fresh HTTPS installation through
`node setup.mjs --install-language fortran` passed in 46.7 seconds on
the development Windows x64 PC (one observation, not a guarantee).
The fresh installed compiler ran the integer array sum (55).
Cross-platform dry-run dependency solves were obtained with micromamba
2.10.0 and recorded in the POSIX pin file. Native runs on all four POSIX
targets are still required.

## Use with explicitly selected upstream tools

Provide trusted absolute executable paths from a compatible native
LFortran and Binaryen installation. Select a successful existing common
WASI SDK/Wasmtime run or selection.json. No implicit TinyGo/Fortran
installation or PATH discovery is performed.

```sh
node cli.mjs --toolchain-root "<common-run>" --fortran-compiler "<absolute lfortran>" --fortran-wasm-as "<absolute wasm-as>" doctor
node cli.mjs --toolchain-root "<common-run>" --fortran-compiler "<absolute lfortran>" --fortran-wasm-as "<absolute wasm-as>" build research/fortran/hello.f90
node cli.mjs --toolchain-root "<common-run>" --fortran-compiler "<absolute lfortran>" --fortran-wasm-as "<absolute wasm-as>" run research/fortran/numerical.f90
```

The CLI checks exact compiler/assembler versions and the compiler's
reported default target architecture; this is not a complete independent
native executable inspection. It rejects additional language tool roots,
missing selectors, unsupported extensions, project commands, guest
arguments and directory mappings. It uses a fresh retained directory in
the selected common workspace, a minimal process environment, argument
arrays rather than shell interpolation, bounded WAT output, and validates
the assembled core module, its WASI import allowlist and _start entry.

Only trusted sources and installed compiler/assembler executables should
be used; compiling native source is not host-sandboxed by Wasmtime.
The direct Wasm binary path is not used. No unknown binary modifications
or upstream source alterations are made.

## Evidence and restrictions

- Windows x64 actual CLI: doctor, standalone build, free-form hello,
  integer array/loop sum, double precision calculation, simple fixed
  form, and STOP 7 all passed; old labeled DO/CONTINUE is unsupported.
- Tests: 4 unit plus 3 native integration tests, all seven passed.
- Combined Fortran, standard Go, CLI, Easy Setup and language selection
  regression: 50 Node tests passed, 0 failures and 0 skips.
- Only standard output and exit handling are qualified; guest stdin,
  argv, file access, multi-file projects, COMMON blocks and broader
  Fortran compatibility are not implemented. The direct backend is
  experimental upstream alpha, not a replacement for full GFortran or
  Flang compatibility.
- Tested Wasm output includes allowed WASI Preview 1 imports and known
  local path scans passed. Do not infer guarantees for arbitrary sources.

The exact Windows x64 upstream package plan is recorded in
`scripts/official-pins-fortran-win-x64.json`. The four POSIX candidate
plans are in `scripts/official-pins-fortran-posix.json` (micromamba
bootstrap, host-specific packages and independent Binaryen archive).
The POSIX lock includes virtual-package solve assumptions.
No binaries are committed.
The upstream package/license inventory needs release review, including
the terms of any emitted or linked runtime code. LFortran BSD-3-Clause,
Binaryen Apache-2.0. See the upstream [LFortran](https://github.com/lfortran/lfortran) and [Binaryen](https://github.com/WebAssembly/binaryen) projects.

Next: qualify native POSIX hosts in public standard runners after owner
approval; review exact package and generated-runtime licensing before public release.
