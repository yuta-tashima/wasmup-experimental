# Source-only distribution and upstream license references

This public reference is adapted from the 2026-11-09 upstream review.
The owner selected MIT for WASMUP v0.1.0 Experimental; see [LICENSE](LICENSE).
That selection applies to WASMUP source, not the downloaded upstream software.
This snapshot contains no upstream binary/source bundle or generated Wasm.
The exact-version evidence below is retained for attribution and future review;
it is not a complete clearance for binary redistribution or legal advice.

Authoritative license references retained from the original review:
[MIT text](https://opensource.org/license/mit) and
[Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0).

## What is distributed today

`git ls-files` and `package.json` show source/docs/tests, no npm dependencies,
no upstream executables/archives and `private: true`. The three root installers
fetch exact official GitHub release URLs into ignored local `.sandbox` runs.
They do not mirror, upload, strip notice files or publish tools. Archive reuse
copies a user's local archives into another local run. This is a different
distribution model from WASMUP shipping those binaries to another person.

Sharing a populated checkout, download cache, preinstalled image/container,
GitHub artifact or executable bundle would redistribute upstream software,
including unused tools inside the SDK. Private sharing also needs the applicable
license conditions. A compiled `.wasm` can incorporate libc/C++ runtime code;
using a compiler does not in general put compiler licensing on all user code,
but linked runtime notices require a separate output review.

## Exact upstream evidence

The [SDK 34 release](https://github.com/WebAssembly/wasi-sdk/releases/tag/wasi-sdk-34)
and [Wasmtime 50.0.1 release](https://github.com/bytecodealliance/wasmtime/releases/tag/v50.0.1)
identify the pinned releases. Release notes do not replace license texts.
SDK tag metadata pins LLVM to `895aa2c896ada719451be2e3673c83da8ddf1141`
and wasi-libc to `2e6fb9d8ee0cdf9e431fbcabe8af3115de000a13`;
see the [tagged submodule tree](https://github.com/WebAssembly/wasi-sdk/tree/wasi-sdk-34/src).

| Component | Files actually reviewed and interpretation |
| --- | --- |
| SDK build/support source | [LICENSE at SDK 34](https://github.com/WebAssembly/wasi-sdk/blob/wasi-sdk-34/LICENSE): Apache-2.0. This alone does not cover every installed tool/library. |
| LLVM toolchain and target runtimes | [LLVM LICENSE.TXT at the SDK gitlink](https://github.com/llvm/llvm-project/blob/895aa2c896ada719451be2e3673c83da8ddf1141/llvm/LICENSE.TXT): Apache-2.0 WITH LLVM-exception, plus legacy and third-party terms identified in that file. The [SDK sysroot build](https://github.com/WebAssembly/wasi-sdk/blob/wasi-sdk-34/cmake/wasi-sdk-sysroot.cmake) includes compiler-rt, libc++, libc++abi and optional libunwind. Review component/file-specific notices before a bundle. The exception permits omission of Apache sections 4(a), 4(b), 4(d) for embedded portions resulting from compilation; it is not a blanket waiver for redistributing the toolchain or unrelated libc code. |
| wasi-libc | [LICENSE index at exact gitlink](https://github.com/WebAssembly/wasi-libc/blob/2e6fb9d8ee0cdf9e431fbcabe8af3115de000a13/LICENSE): multiple Apache/LLVM/MIT options for its own work, with original third-party terms retained. Reviewed [musl COPYRIGHT](https://github.com/WebAssembly/wasi-libc/blob/2e6fb9d8ee0cdf9e431fbcabe8af3115de000a13/libc-top-half/musl/COPYRIGHT) (MIT plus embedded notices), [Cloudlibc LICENSE](https://github.com/WebAssembly/wasi-libc/blob/2e6fb9d8ee0cdf9e431fbcabe8af3115de000a13/libc-bottom-half/cloudlibc/LICENSE) (BSD-2-Clause), and [musl-fts COPYING](https://github.com/WebAssembly/wasi-libc/blob/2e6fb9d8ee0cdf9e431fbcabe8af3115de000a13/fts/musl-fts/COPYING) (BSD-3-Clause). Index also identifies dlmalloc CC0 and emmalloc MIT: retain/review the allocator source notices in any complete bundle/output inventory. |
| SDK host additions | [Tagged toolchain build](https://github.com/WebAssembly/wasi-sdk/blob/wasi-sdk-34/cmake/wasi-sdk-toolchain.cmake) pins libedit 20251016-3.1, libxml2 2.15.2 and wasm-component-ld 0.5.30. Inspected libedit COPYING (BSD-3-Clause) and libxml2 Copyright (MIT, with file-specific exceptions) from the linked upstream archives in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md). Linux ELF evidence confirms libedit/libxml2 are actually packaged. Windows disables libedit by default; do not assume identical host inventories. LLVM zlib/zstd are disabled in this build configuration. |
| wasm-component-ld | Inspected published 0.5.30 Cargo.toml and all three LICENSE files from its [exact source crate](https://crates.io/api/v1/crates/wasm-component-ld/0.5.30/download): Apache-2.0 WITH LLVM-exception OR Apache-2.0 OR MIT. Its transitive Rust dependency inventory is still required for bundling. Being unused by WASMUP's Preview 1 flow does not remove it from a redistributed SDK archive. |
| Wasmtime / Cranelift | [v50.0.1 LICENSE](https://github.com/bytecodealliance/wasmtime/blob/v50.0.1/LICENSE) includes Apache-2.0 WITH LLVM-exception; [Cargo.toml](https://github.com/bytecodealliance/wasmtime/blob/v50.0.1/Cargo.toml) confirms the expression. [Release packaging](https://github.com/bytecodealliance/wasmtime/blob/v50.0.1/ci/build-tarballs.sh) copies LICENSE/README into CLI archives. [Build flags](https://github.com/bytecodealliance/wasmtime/blob/v50.0.1/ci/build-release-artifacts.sh) enable additional features. Neither that single LICENSE nor the [cargo-deny allowlist](https://github.com/bytecodealliance/wasmtime/blob/v50.0.1/deny.toml) is a complete attribution inventory for the executable. |

Selected Wasmtime dependencies were resolved from the exact
[50.0.1 Cargo.lock](https://github.com/bytecodealliance/wasmtime/blob/v50.0.1/Cargo.lock)
and their published source crates were inspected, including actual license files:

| Locked dependency | Source files reviewed / relevant terms |
| --- | --- |
| [ring 0.17.14](https://docs.rs/crate/ring/0.17.14/source/) | LICENSE, LICENSE-BoringSSL, LICENSE-other-bits, once_cell licenses and fiat license; crate metadata says Apache-2.0 AND ISC. Preserve component notices, including MIT options for once_cell. The Wasmtime cargo-deny clarification uses a broader/different expression; use actual versioned files for a bundle. |
| [rustls-webpki 0.103.15](https://docs.rs/crate/rustls-webpki/0.103.15/source/LICENSE) | ISC; copyright/permission notice required. |
| [webpki-roots 1.0.7](https://docs.rs/crate/webpki-roots/1.0.7/source/LICENSE) | CDLA-Permissive-2.0; include the agreement with redistributed data. |
| [unicode-ident 1.0.24](https://docs.rs/crate/unicode-ident/1.0.24/source/) | (MIT OR Apache-2.0) AND Unicode-3.0; inspected all three license files. |
| [encoding_rs 0.8.31](https://docs.rs/crate/encoding_rs/0.8.31/source/) | (Apache-2.0 OR MIT) AND BSD-3-Clause; inspected LICENSE-APACHE, LICENSE-MIT, LICENSE-WHATWG. |

These are selected locked dependencies, **not proof that every lockfile package is
linked on every target**, nor a complete transitive inventory. An allowlist that
permits MPL-2.0 does not prove MPL code is present. Any included file-level
copyleft code needs its specific source-availability obligations assessed.
Host Node/Python/Git and system libraries are prerequisites, not shipped by this
repository. Bundling them would expand this review.

## Binary and output redistribution remain a separate review

Earlier hash-verified Linux archive inspection found no SDK archive paths matching
license/notice/copyright/copying, while Wasmtime included its root LICENSE.
A filename scan does not prove absence of in-source notices. Installers preserve
archive contents but do not fetch supplemental license bundles. Do not rely on
an SDK root license being present in the archive.

Before distributing any archive, tool installation, cache or image, enumerate all
packaged and compiled-in components for each exact target and build configuration.
Resolve missing SDK notices, allocators, LLVM third-party code, Rust dependencies
and linked host runtimes. A URL index alone does not satisfy binary notice duties.
Prepare applicable full license/copyright/NOTICE texts, retain upstream notices,
mark modifications when required, and separately review linked libc/C++ runtime
content in generated Wasm. Do not invent a NOTICE file where upstream supplies none.

The selected dependency evidence above is incomplete by design. Consumer-host
qualification and distribution scope are described in [README.md](README.md).

## v0.3.0 source-only scope update

The additional TinyGo, Go and Binaryen license texts at the exact tags are
referenced in THIRD-PARTY-NOTICES.md. Their archives, installed tools, caches
and generated WASM are excluded. The WASMUP MIT selection remains unchanged.
Redistribution of those upstream binaries or linked runtime code requires a
separate complete inventory and license review. No such clearance is claimed.

## v0.4.0 scope

The same pinned upstream versions are used on additional native CPU architectures.
This remains source-only distribution. The existing upstream license references
apply to the reviewed projects; additional host archive contents and transitive
runtime inventories are not cleared for binary redistribution.

## v0.5.0 scope

New project adapters and examples are source-only. Optional CMake and Ninja
are user-provided tools, not bundled or downloaded by WASMUP. The existing
upstream binary redistribution exclusions remain in force.

## v0.6.0 scope

Zig installer, project adapter and examples are source-only. The Zig archive
is retrieved by the user; no compiler, libc, cached or linked WASM outputs
are included. A separate exact-component review is required before binary
redistribution. The terminal demo is a replay of actual command output.

## v0.7.0 scope

AssemblyScript installer, exact npm lockfile, adapter and examples are source-only. The three upstream npm packages are downloaded by the user, not redistributed. Separate component review is required for binary redistribution.

## v0.8.0 scope

The polyglot adapter, manifest and example contain source only. No compiled
Wasm modules or upstream binaries are distributed. The same separate
component review requirement applies to any binary distribution.

## v0.9.0 scope

Easy Setup and Windows TinyGo HTTPS changes are source-only. The existing
Windows inbox curl is invoked at install time, not redistributed.

## v1.0.0-rc.4 COBOL source-only scope

The external GnuCOBOL compiler is not bundled. Runtime libraries are built locally from verified upstream source; Berkeley DB is disabled. A generated copy of call.c is adapted locally for static module resolution and WASI callback signatures, retaining upstream copyright/LGPL notices and recording modifications. The MIT license applies to WASMUP-owned orchestration, not upstream runtime code.

Static linking introduces separate distribution obligations. Review LGPL section 4 and other component terms before conveying outputs; corresponding source, relinkable application code, license texts/notices and installation information may be required. Local relinking has been demonstrated but a complete corresponding-source/relink distribution package and per-member SDK notices are not qualified. Do not redistribute linked Wasm or tool caches on the strength of this source-only review. See [COBOL setup](COBOL-SETUP.md).


## v1.0.0-rc.7 Fortran source-only scope

Reviewed the exact upstream LFortran v0.71.0, Binaryen version_133 and
Mamba 2.10.0 LICENSE documents and the retained Windows package license
inventory. LFortran's principal BSD-3-Clause grant coexists with
component-specific notices; Binaryen's Apache-2.0 license references
third-party components; Mamba's principal grant is BSD-3-Clause. The
locked macOS packages report permissive licenses and MPL-2.0 for zeromq;
Windows additionally references Microsoft SDK/VC runtime terms. Linux
compiler package metadata is not a complete inventory of statically
bundled dependencies.

The WASMUP-owned installer uses pinned official release assets and
conda-forge packages as external tools downloaded/installed by the
user, not bundled or redistributed. The WAT adapter calls an unmodified
upstream compiler and assembler; no upstream source is copied into the
adapter or samples. The release excludes generated Wasm, WAT, upstream
archives, and all installed compiler/runtime bytes. The WASMUP license
remains MIT for its own code. This source-only review does not clear
the redistribution of any installed third-party package or generated
component/Wasm that incorporates runtime or other third-party code.
Preserve notices and review exact terms before separately redistributing
such artifacts. This review is not legal advice.

See [third-party notices](THIRD-PARTY-NOTICES.md) for exact-version references.

## v1.0.0-rc.8 Jco source-only scope

Inspected the exact locally installed npm packages (Jco 1.44.0, ComponentizeJS
0.25.1 and compatibility package 0.19.3, componentize-qjs 0.6.2 including
native Windows x64 binding, and Wizer 10.0.0). Jco manifest and both
ComponentizeJS LICENSE files identify Apache-2.0 with LLVM exception.
ComponentizeJS npm manifests omit the license field but the installed
license text is present. componentize-qjs manifest/LICENSE are Apache-2.0;
Wizer manifest reports Apache-2.0 and its installed LICENSE.md includes the
LLVM exception. The pinned componentize-py crate's Cargo manifest declares
Apache-2.0 WITH LLVM-exception OR Apache-2.0 OR MIT; its source LICENSE
is downloaded and verified alongside WIT inputs.

The exact npm v3 lock comprises 220 non-root entries with HTTPS npm registry
tarball URLs and SHA-512 integrity. Stated metadata: MIT 138, Apache-2.0 40,
Apache-2.0 with LLVM exception 34, BlueOak-1.0.0 2, BSD-3-Clause 1,
BSD-2-Clause 2, 0BSD 1, and 2 missing (the two ComponentizeJS packages whose
LICENSE files were inspected). This is package metadata, not a complete
list of every statically embedded component in upstream binaries.

WASMUP ships only its own orchestration code, original examples, installer
pin metadata and documentation. Upstream npm packages and the crate WIT are
downloaded locally by the user; no upstream package, copied WIT, toolchain
binary, or generated Wasm is included. The installer does not modify or
repackage the upstream toolchain, and retains the source license. Source-only
MIT distribution is the reviewed scope, not legal advice or clearance for
separately conveyed generated components.

ComponentizeJS embeds the StarlingMonkey/SpiderMonkey engine; componentize-qjs
embeds a QuickJS engine and its supporting runtime. Their output is not simply
the user's source code. The applicable engine, runtime, transitive dependency,
copyright notices and source-availability requirements (including any
MPL-covered code in a particular artifact) must be reviewed before distributing
those outputs. No complete output-specific SBOM or corresponding-source
package is asserted. Do not redistribute tool caches based on this review.

Upstream references: [Jco](https://github.com/bytecodealliance/jco),
[ComponentizeJS](https://github.com/bytecodealliance/ComponentizeJS),
[StarlingMonkey](https://github.com/bytecodealliance/StarlingMonkey),
[componentize-qjs](https://github.com/andreiltd/componentize-qjs),
[QuickJS](https://github.com/quickjs-ng/quickjs),
[Wizer](https://github.com/bytecodealliance/wizer),
[componentize-py](https://github.com/bytecodealliance/componentize-py).

## Lua source-only candidate

Lua 5.5.1 is distributed by Lua.org under MIT. The installer verifies the official SHA-256 and every selected upstream source file; no upstream sources or runtime binaries are committed. WASMUP adds only a C entry adapter and explicit ENOSYS stubs for unsupported shell/temporary-file functions. Generated modules embed the upstream Lua notice and write LUA-LICENSE.txt. This does not establish full redistribution clearance for all linked SDK runtime code.
