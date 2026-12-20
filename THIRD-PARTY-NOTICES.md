# Upstream attribution for installer downloads

Reviewed 2026-11-09. WASMUP uses the following upstream projects through
user-initiated downloads. They are maintained by their respective contributors;
no endorsement is implied. Their licenses do not license WASMUP itself.

| Project | Attribution and authoritative terms |
| --- | --- |
| WASI SDK 34 | WebAssembly/wasi-sdk contributors; [SDK LICENSE](https://github.com/WebAssembly/wasi-sdk/blob/wasi-sdk-34/LICENSE) (Apache-2.0). |
| LLVM, Clang, LLD, compiler-rt, libc++, libc++abi and libunwind | LLVM Project contributors; [pinned LLVM license and exceptions](https://github.com/llvm/llvm-project/blob/895aa2c896ada719451be2e3673c83da8ddf1141/llvm/LICENSE.TXT), with component/file-specific terms. |
| wasi-libc | wasi-libc contributors and incorporated authors, including musl, Cloudlibc and musl-fts; [pinned license index](https://github.com/WebAssembly/wasi-libc/blob/2e6fb9d8ee0cdf9e431fbcabe8af3115de000a13/LICENSE). |
| wasm-component-ld 0.5.30 | Bytecode Alliance/wasm-component-ld contributors; [published source and license files](https://docs.rs/crate/wasm-component-ld/0.5.30/source/). |
| Wasmtime 50.0.1, including Cranelift | Bytecode Alliance/Wasmtime contributors; [LICENSE including LLVM exception](https://github.com/bytecodealliance/wasmtime/blob/v50.0.1/LICENSE). |
| libedit 20251016-3.1 | The Regents of the University of California and contributors, including Christos Zoulas; COPYING in the [upstream source archive](https://thrysoee.dk/editline/libedit-20251016-3.1.tar.gz). |
| libxml2 2.15.2 | Daniel Veillard and The Libxml2 Contributors; Copyright and file-specific notices in the [upstream source archive](https://download.gnome.org/sources/libxml2/2.15/libxml2-2.15.2.tar.xz). |

This is an attribution/reference index for the current download-only repository,
**not a complete license-text bundle for binary redistribution**. Preserve every
notice present in downloaded archives. Before sharing archives, installed tools,
containers, caches or linked Wasm outputs, follow [LICENSE-REVIEW.md](LICENSE-REVIEW.md).
The Wasmtime executable also incorporates third-party Rust dependencies; the
review records selected exact-version license evidence and the remaining inventory gap.

## Rust installer additions (v0.2.0 experimental)

Rustup 1.29.2 and Rust 1.99.1 (compiler, Cargo and standard libraries) are
obtained from the official Rust distribution server by user-initiated download.
See the [Rust licensing policy](https://rust-lang.org/policies/licenses/),
[Rustup project terms](https://github.com/rust-lang/rustup) and
[Rust project license/copyright files](https://github.com/rust-lang/rust).
The projects are generally dual MIT/Apache-2.0 licensed, with component-specific
terms and third-party notices. This source-only index does not clear binary or
linked-Wasm redistribution; preserve installed notices and review exact-version
component inventories before sharing any downloaded or compiled binary.

## TinyGo installer additions (v0.3.0)

- TinyGo 0.44.0: [exact LICENSE](https://github.com/tinygo-org/tinygo/blob/v0.44.0/LICENSE), BSD-style terms; includes portions of Go and LLVM (Apache-2.0 with LLVM exceptions).
- Go 1.27.4: [exact LICENSE](https://github.com/golang/go/blob/go1.27.4/LICENSE), BSD-3-Clause terms.
- Binaryen 133: [exact LICENSE](https://github.com/WebAssembly/binaryen/blob/version_133/LICENSE), Apache-2.0.

Official archives are downloaded by the user and checked against recorded
SHA256 values. Preserve all upstream notices. This is not an exhaustive
inventory of compiled-in dependencies or linked Go/Wasm runtime code.

## Zig installer additions (v0.6.0)

Zig 0.17.1 is downloaded from the official Zig distribution site after
explicit user request, with pinned size and SHA256. See the [Zig source and
license notices](https://github.com/ziglang/zig) and preserve all notices in
the upstream archive. No Zig compiler, standard library, libc or compiled
Wasm is redistributed by this source snapshot.

## AssemblyScript installer additions (v0.7.0)

AssemblyScript 0.28.21, Binaryen 131.0.0-nightly.20260721 and long 5.3.2
(all Apache-2.0 according to the pinned packages' own manifests) are retrieved
from npm on explicit user request. See the upstream package license notices;
preserve them in retained installations. No npm package or compiled WASM is
redistributed in this source snapshot.

## Experimental COBOL source-only addition (v1.0.0-rc.4)

- GnuCOBOL 3.2: compiler GPL-3.0-or-later; libcob runtime LGPL-3.0-or-later. [Upstream](https://gnucobol.sourceforge.io/further-information.html).
- GMP 6.3.0: LGPL-3.0-or-later or GPL-2.0-or-later. [Upstream](https://gmplib.org/).
- GNU Libtool 2.6.2 / libltdl: library LGPL terms with a conditional exception; no reliance on the exception here. [Upstream](https://www.gnu.org/software/libtool/).
- MSYS2 base and signed UCRT64 packages are fetched at install time. Package versions are rolling. [Upstream](https://www.msys2.org/).
- WASI SDK 34.0 includes runtime components (wasi-libc and compiler-rt) with their own licenses and notices; preserve all upstream notices.

No upstream archive, installed tool, generated modified runtime source, runtime library or Wasm binary is included in this repository. The locally generated call.c adaptation preserves upstream copyright and LGPL notices, with a WASMUP modification notice. See [COBOL setup](COBOL-SETUP.md) for constraints; this index does not clear binary redistribution.

## Standard Go development addition (2026-12-20)

Go 1.27.4 is an upstream SDK obtained from the official Go download service or a verified retained archive. See the [Go license](https://go.dev/LICENSE) (BSD-style); preserve its included copyright and third-party notices. Standard Go is used as an external compiler, not redistributed in this source-only WASMUP repository. This reference does not establish that every generated Wasm or bundled dependency is cleared for redistribution.


## Experimental Fortran (2026-12-20)

External upstream tools: [LFortran 0.71.0 LICENSE](https://github.com/lfortran/lfortran/blob/v0.71.0/LICENSE)
(main BSD-3-Clause grant alongside component-specific notices including an
Apache-2.0 WITH LLVM-exception file), [Binaryen 133 LICENSE](https://github.com/WebAssembly/binaryen/blob/version_133/LICENSE)
(Apache-2.0 plus third-party references), and [Mamba 2.10.0 LICENSE](https://github.com/mamba-org/mamba/blob/2.10.0/LICENSE)
(BSD-3-Clause). Preserve the installed third-party notices.
The Windows x64 installer uses the exact pinned micromamba bootstrap
and conda-forge package lock in scripts/official-pins-fortran-win-x64.json.
The 15 packages have their own notices and terms, including bundled
Microsoft runtime components. Preserve their installed notices.
The source-only installer does not redistribute downloaded binaries.
Downloaded packages, transitive bundled components and generated/linked runtime
code are not cleared for binary redistribution by this source-only review.


The 2026-12-20 POSIX solver records package-declared license metadata in
the POSIX lock. macOS declarations include BSD-2/3-Clause, MIT, ISC,
Zlib, X11, Apache-2.0 (libcxx with LLVM exception), MPL-2.0 (zeromq).
Windows installed conda metadata also declares Microsoft Windows SDK 10
and Visual C++ runtime license references (ucrt, vc14_runtime, vcomp14).
Linux compiler packages declare BSD-3-Clause but package-level metadata
does not inventory statically bundled dependencies. This is a preliminary
inventory, not a finding that all generated or bundled artifacts may be
redistributed. The release contains only WASMUP source and metadata.

## v1.0.0-rc.8 experimental JavaScript/TypeScript

- Jco 1.44.0: npm manifest Apache-2.0 WITH LLVM-exception.
- ComponentizeJS 0.25.1 and compatibility package 0.19.3: upstream package
  LICENSE files include Apache-2.0 with LLVM exception; npm license metadata absent.
- componentize-qjs 0.6.2: npm manifest Apache-2.0.
- Wizer 10.0.0: npm manifest Apache-2.0; local package LICENSE.md includes LLVM exception.
- Node.js and npm are supplied by the user (or hosted CI). WASI 0.2.0 WIT
  definitions are acquired from the pinned official componentize-py 0.26.0
  crate, retaining its source LICENSE on the user's host. No Python compiler
  is installed by Jco setup.

The npm lock records upstream tarball URLs, integrity and declared license
metadata. The release distributes WASMUP source and pin metadata only;
third-party packages, WIT copies, embedded runtime binaries and generated
components are not distributed. See LICENSE-REVIEW.md for the source-only scope. A complete embedded-runtime
and output-specific inventory is not established; no redistributed toolchain
or generated-artifact clearance claimed.

## Experimental Lua (2026-12-20)

Lua 5.5.1 is MIT-licensed upstream software (Lua.org, PUC-Rio). The source-only distribution includes pin metadata and a WASMUP entry adapter, not Lua upstream sources or generated Wasm. The installer fetches and verifies official source; each generated module includes the exact upstream Lua notice in a custom section and a companion LUA-LICENSE.txt. Preserve notices on redistribution; other linked runtime terms need separate review. See [upstream license](https://www.lua.org/license.html).
