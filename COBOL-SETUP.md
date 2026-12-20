# Experimental COBOL (WASI Preview 1)

rc.5 supports native Windows x64, Linux x64/ARM64 and macOS x64/ARM64 experimentally. Qualification is tracked below; Windows ARM64 COBOL is excluded, and WSL is not a substitute for a native host. It uses upstream GnuCOBOL 3.2 as an external COBOL-to-C translator, GMP 6.3.0 and libtool/libltdl 2.6.2, then WASI SDK 34.0 and Wasmtime 50.0.1. It is not a new COBOL compiler.

## Install and try

Use a trusted user-owned source checkout, a native Node.js 22 or 24 standard-user shell, HTTPS access and several GiB of free disk space. Run from the repository root. On POSIX, the checkout must have ordinary non-group/world-writable ancestors and an existing .sandbox must already be owned by you with mode 0700. WASMUP creates it privately when absent; it does not silently repair insecure permissions.

### Native prerequisites

- Windows x64: inbox Windows PowerShell 5.1, curl.exe and tar.exe; WASMUP prepares the pinned MSYS2 base and signed UCRT64 build packages.
- GNU/Linux x64/ARM64: native Python 3.12+ as described in [Easy Setup](EASY-SETUP.md); native Bash, curl, compiler, make, GMP and libltdl development libraries, bison, flex, m4 and xz tools. The hosted Ubuntu 24.04 jobs use:

```sh
sudo apt-get update
sudo apt-get install -y --no-install-recommends build-essential libgmp-dev libltdl-dev bison flex m4 xz-utils curl
```

- macOS Intel/Apple Silicon: native Python 3.12+, native compiler/make (Xcode Command Line Tools) and Homebrew dependencies. Use a native shell outside Rosetta on Apple Silicon. The CI configuration for GNU sed/coreutils and native headers is:

```sh
brew install gmp libtool coreutils gnu-sed
export PATH="$(brew --prefix coreutils)/libexec/gnubin:$(brew --prefix gnu-sed)/libexec/gnubin:$PATH"
export CPPFLAGS="-I$(brew --prefix gmp)/include -I$(brew --prefix libtool)/include"
export LDFLAGS="-L$(brew --prefix gmp)/lib -L$(brew --prefix libtool)/lib"
```

The package manager commands are prerequisite preparation, not WASMUP commands. Install only what is needed; run WASMUP itself without administrative privileges.

### Select and install

```powershell
node setup.mjs --plan-languages cobol
node setup.mjs --install-language cobol
```

This downloads verified source archives, builds the compiler and guest libraries locally, and verifies Hello. On Windows it also downloads and prepares MSYS2; Linux/macOS use the native prerequisites above. An existing verified C/C++ SDK/Wasmtime receipt is reused when available; otherwise the common toolchain is installed. Keep the printed selection and all referenced local directories.

Use the printed selection-common.json path in place of the placeholder:

```powershell
node setup.mjs --with cobol "<selection-common.json>" run research/cobol/hello.cob
node setup.mjs --with cobol "<selection-common.json>" run research/cobol/dynamic-arg-main.cob research/cobol/dynamic-arg-sub.cob
node setup.mjs --with cobol "<selection-common.json>" run research/cobol/args.cob -- ARG
node setup.mjs --with cobol "<selection-common.json>" build research/cobol/hello.cob
```

The first two print WASMUP COBOL OK and 0042. The third reads a line from standard input. The build command creates a fresh dist/cobol-* directory. For file programs, use an explicit Wasmtime directory mapping (for example --dir "C:/your/data::/"). Do not grant unnecessary directory access.

## Platforms and verification

Release integration evidence: [GitHub Actions run 50573343141](https://github.com/yuta-tashima/wasmup-experimental/actions/runs/50573343141), tested commit 8d48333. These are observed results, not performance guarantees. Times cover the seven source-build and verification stages only, excluding downloads and prerequisite preparation.

| Native host | Integrated result | Source-build time |
| --- | --- | --- |
| Windows x64 | 27 passed, 0 failed, 1 POSIX-only test skipped | 424 s (7 min 4 s) |
| Linux x64 | 28 passed, 0 failed, 0 skipped | 81 s |
| Linux ARM64 | 28 passed, 0 failed, 0 skipped | 50 s |
| macOS Intel | 28 passed, 0 failed, 0 skipped on retry | 280 s (4 min 40 s) |
| macOS ARM64 | 28 passed, 0 failed, 0 skipped | 130 s |
| Windows ARM64 | Excluded from COBOL | Not applicable |

Across the five enabled hosts, 139 tests passed, 0 failed and 1 POSIX-only test was skipped on Windows. The first macOS Intel attempt timed out downloading from the GNU server; the rerun of the same tested commit passed. The rc.4 Windows x64 measurements were 679, 699, 712 and 814 seconds. The Windows hosted integration uses the documented explicit C/C++ installer and tests reuse of its verified receipt because the hosted runner is elevated; it does not qualify fresh standard-user Easy Setup. The earlier native portability probe passed on the four Linux/macOS hosts ([run 50568859793](https://github.com/yuta-tashima/wasmup-experimental/actions/runs/50568859793)). Windows ARM64 diagnostics found a native ARM64 GnuCOBOL executable but x64 PE binaries in the pinned WASI SDK 34.0 Windows ARM64 archive ([run 50569533023](https://github.com/yuta-tashima/wasmup-experimental/actions/runs/50569533023)). No claim is made about other SDK versions or full COBOL compatibility.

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
