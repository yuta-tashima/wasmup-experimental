# C/C++ Easy Setup

Easy Setup in v0.9.0 Experimental installs WASI SDK 34 and
Wasmtime 50.0.1 for C, C++ and WASI Preview 1 modules. Use a standard-user shell
and native Node.js in a trusted, writable checkout. The workflow runs directly
with Node and uses a selection stored in the checkout across shell sessions.

## Prerequisites

| Host | Install prerequisites |
| --- | --- |
| Windows x64 or ARM64 | Matching native Node.js and inbox Windows PowerShell 5.1, `curl.exe` and `tar.exe`. The current PowerShell policy must allow the checkout's installer scripts. |
| GNU/Linux x64 or ARM64 | Native Node.js and `python3` 3.12 or later on `PATH` with `ssl`, `gzip`, `lzma`, `zlib` and `hashlib`. The pinned tools require a compatible GNU/Linux loader and runtime libraries. Linux x64 qualification observed glibc, `libstdc++`, `libgcc_s` and `libtinfo`. Use a filesystem that can execute the installed tools. |
| macOS Intel or Apple Silicon | Native Node.js and `python3` 3.12 or later with the same Python modules. On Apple Silicon, use a native shell outside Rosetta. |

Allow several GiB for retained archives, tools and builds. Installation needs
HTTPS access to GitHub release assets and their redirects, with normal certificate
verification. Keep checkout and receipt paths free of redirection. On POSIX, the
paths must have ordinary ancestors without group/world write access, and any
existing checkout `.sandbox` must be owned by you with mode `0700`.

## Install and use

Run these commands in the checkout.

```sh
node setup.mjs --check
node setup.mjs --install-c-cpp
node setup.mjs doctor
node setup.mjs run hello.c
node setup.mjs run hello_cpp.cpp
```

`--check` reports local prerequisites, pinned downloads, destinations and disk
space where available. It only runs local probes and the host installer's read-only
plan. HTTPS, archive validation, native loading and both Hello checks happen
during the explicitly requested install. Windows Easy Setup uses the inbox tools
and requires no Python. After selecting C/C++, POSIX commands use Node and the
installed tools without needing Python.

Use the same commands in each new shell. From a different directory, pass an
absolute path to `setup.mjs` and to your input, or use an input path relative to
that shell's current directory. You can invoke Node by its absolute path. Quote
paths that contain spaces.

```sh
node setup.mjs build hello_cpp.cpp
node setup.mjs run '/path/to/built/hello_cpp.wasm'
node setup.mjs build-project examples/project-c/wasmup.json
node setup.mjs run-project examples/project-cpp/wasmup.json
```

`doctor` probes the selected Clang, Clang++, Wasm linker and Wasmtime and reports
the other language toolchains as unselected. An unavailable required tool results
in a nonzero status. Builds print and retain a new artifact path in the selected
run's workspace each time. Compiler and Wasm guest exit codes pass through to the
calling shell. Checkout-local use works without activation or persistent changes
to `PATH` or shell profiles.

## Repeat or recover

Each successful install or explicit selection saves a fresh
`.sandbox/easy-c-cpp-<id>/selection.json` and a ready marker. With one ready
selection, `--install-c-cpp` checks it and prints its commands again. With several,
choose the exact selection file shown in setup's output.

```sh
node setup.mjs --selection-file '/path/to/checkout/.sandbox/easy-c-cpp-<id>/selection.json' doctor
```

Use `--selection-file` before the command. A failed install reports the stage and
retained paths. You can retry `--install-c-cpp` or explicitly reuse a trusted run
that has a PASS receipt for both Hello examples.

```sh
node setup.mjs --select-c-cpp '/path/to/installer-run/result.json'
```

You can also pass the containing run directory. This validates the receipt and
runs selected CLI smoke before publishing the new selection. Existing runs,
selections and artifacts are retained. Keep the checkout, selections and runs at
their original paths. If a corrupt selection and a newly recovered one both appear,
pass the new selection file explicitly. Run one installer at a time.

Full and core installation, the optional `wasmup` shell function, and standalone
offline archive installation are documented in the [README](README.md)
and [C/C++ installer guide](C-HELLO.md).

## Verification scope

The Easy Setup fixtures cover preflight, selection validation, recovery and CLI
exit status. `easy-setup.test.mjs` also has a native integration test using an
existing pinned run. Set `WASMUP_EASY_SETUP_TEST_RECEIPT` to a trusted C/C++ PASS
receipt or run directory with a writable workspace, then run
`node --test easy-setup.test.mjs` in a standard-user shell. The test uses fresh
shells and creates new builds while checking that the receipt and original Hello
modules are preserved.

A fresh Windows x64 checkout passed installation and C/C++ execution without Python on PATH.
A fresh OS was not tested. Native development CI passed on Linux x64/ARM64
and macOS Intel/Apple Silicon (66 Node and 30 Python tests per host; no
failures or skips). Easy Setup on Windows ARM64 remains unqualified. The
public snapshot passed native Windows x64 Easy Setup and offline tests; its
own hosted native CI has not been run.
