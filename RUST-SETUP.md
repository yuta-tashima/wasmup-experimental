# Experimental Rust setup

Use [the unified setup](README.md#quick-start) for C/C++/Rust. For separate
installation, run the relevant pair from a trusted user-owned checkout:

Native Windows x64 or ARM64 (PowerShell):

```powershell
powershell.exe -NoProfile -File .\install-rust.ps1 -Plan
powershell.exe -NoProfile -File .\install-rust.ps1 -Install
```

Linux x64/ARM64 or native macOS x64/ARM64:

```sh
python3 -B install-rust-posix.py --plan
python3 -B install-rust-posix.py --install
```

Rustup 1.29.2 and Rust 1.99.1 are fixed, with target wasm32-wasip1.
Windows ARM64 uses the MSVC host distribution; x64 retains the GNU host.
The bootstrap and release manifest SHA256 are checked against recorded
official hashes. Rustup verifies its components; the manifest precheck
does not independently pin all subsequent Rustup requests. No signatures
are verified by WASMUP. Each attempt uses isolated CARGO_HOME and RUSTUP_HOME,
does not edit persistent PATH and retains files. The installer receipt verifies
compilation, not runtime execution. Runtime smoke is part of unified setup.

Use both actual retained successful C/C++ and Rust run directories:

```sh
node setup.mjs --select <c-run> <rust-run>
```

Source the printed activation command, then run `wasmup run hello.rs`.
Do not select partial runs or move installed directories. Offline Rust
installation and consumer machine qualification remain outstanding.
