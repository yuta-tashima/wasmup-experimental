# Experimental COBOL (WASI Preview 1)

This preview runs on native Windows x64 only. Windows ARM64, Linux x64/ARM64 and macOS x64/ARM64 remain unqualified and are not enabled. WSL is not a substitute for a native host. It uses upstream GnuCOBOL 3.2 as an external COBOL-to-C translator, GMP 6.3.0 and libtool/libltdl 2.6.2, then WASI SDK 34.0 and Wasmtime 50.0.1. It is not a new COBOL compiler.

## Install and try

Use a trusted user-owned source checkout; native Windows x64 Node.js 22 or 24, PowerShell, curl.exe and tar.exe, network access and sufficient free disk space are required. Run from the repository root.

```powershell
node setup.mjs --plan-languages cobol
node setup.mjs --install-language cobol
```

This downloads verified source archives and a pinned MSYS2 base, installs signed UCRT64 packages (rolling package versions), builds the compiler and guest libraries locally, and verifies Hello. An existing verified C/C++ SDK/Wasmtime receipt is reused when available; otherwise the common toolchain is installed. No administrator install or WSL is intended. A clean Windows x64 internal trial took 679 seconds for the seven build/verification stages excluding downloads and common SDK/MSYS preparation; the fresh public candidate succeeded in 712 seconds, and other measurements were 699 and 814 seconds. Total first setup can be longer. Keep the selection and all referenced local directories.

Use the printed selection-common.json path in place of the placeholder:

```powershell
node setup.mjs --with cobol "<selection-common.json>" run research/cobol/hello.cob
node setup.mjs --with cobol "<selection-common.json>" run research/cobol/dynamic-arg-main.cob research/cobol/dynamic-arg-sub.cob
node setup.mjs --with cobol "<selection-common.json>" run research/cobol/args.cob -- ARG
node setup.mjs --with cobol "<selection-common.json>" build research/cobol/hello.cob
```

The first two print WASMUP COBOL OK and 0042. The third reads a line from standard input. The build command creates a fresh dist/cobol-* directory. For file programs, use an explicit Wasmtime directory mapping (for example --dir "C:/your/data::/"). Do not grant unnecessary directory access.

## Scope

- Free-format .cob and .cbl source; decimal arithmetic, tables, standard streams, guest arguments, sequential files and explicit directory mapping.
- Multiple source modules linked into the same Wasm command; tested name-based CALL, selected BY REFERENCE/CONTENT/VALUE signatures, RETURNING and CANCEL. This is not independent Wasm-component linking or arbitrary dynamic loading.
- No Berkeley DB, indexed file access, ncurses screen support, XML/JSON support or native process launching. File locking/concurrent access semantics are not guaranteed. COPY/copybooks, fixed-format sources, arbitrary COBOL features and external/native libraries are not qualified.
- The build stages sources under relative unit names. Diagnostics may use these names. Only trusted input and tool installations should be used.
- This is not yet a production migration or interoperability solution; Project BABYLON remains research.

## Distribution

The release contains source scripts and fixtures only; it does not ship GnuCOBOL, MSYS2, GMP, libltdl, SDK, Wasmtime, build caches, modified/generated runtime source or Wasm binaries. The WASMUP-owned orchestration is MIT; upstream files retain their own terms. The builder generates a modified copy of GnuCOBOL call.c locally, retaining its copyright, LGPL notice and a dated modification notice. The original upstream source archive is unchanged.

GnuCOBOL's compiler is GPL-3.0-or-later; libcob is LGPL-3.0-or-later. GMP is available under LGPL-3.0-or-later or GPL-2.0-or-later; libltdl has LGPL terms and a conditional exception (not relied on here). See exact downloaded source notices, the [GnuCOBOL project](https://gnucobol.sourceforge.io/further-information.html), [GNU LGPL](https://www.gnu.org/licenses/lgpl-3.0.html), [GMP](https://gmplib.org/), and [GNU Libtool](https://www.gnu.org/software/libtool/).

Generated Wasm statically incorporates upstream runtime code. Before conveying it to others, separately review the applicable licenses and meet their requirements, including notices, license texts and, where applicable, corresponding source and relinkable application code or other compliant relinking mechanisms and installation information. A local replacement/relink experiment is not a complete redistribution package. WASI SDK runtime component notices also require review. Do not distribute tool caches or assume the MIT license alone covers generated binaries. This is not legal clearance.

See [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) and [LICENSE-REVIEW.md](LICENSE-REVIEW.md).
