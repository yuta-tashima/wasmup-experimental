#!/usr/bin/env python3
"""Experimental isolated Rust installer for Linux and macOS x64/arm64."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import platform
import stat
import subprocess
import sys
import urllib.request
import uuid

RUSTUP = "1.29.2"
RUST = "1.99.1"
TARGET = "wasm32-wasip1"
BASE = "https://static.rust-lang.org"
MANIFEST = "fb152be80975c194aa5fc684b2aec3a6e14e2b855efe2faa4e5f8ae6e590f463"
HOSTS = {
    ("Darwin", "x86_64"): ("x86_64-apple-darwin", "b9610730ddeef52765723847866fd1e3540b2bf7d5ab0c324aa143a5edf25ba0"),
    ("Linux", "aarch64"): ("aarch64-unknown-linux-gnu", "a9c168dbea81a84671c6b7a5c1795cb0eb699020110d107ddfca427bd797e697"),
    ("Linux", "x86_64"): ("x86_64-unknown-linux-gnu", "5be191e8c70a5007074254cb74d78dbfdd25cd5a61c27de7b8e5410122ec24f4"),
    ("Darwin", "arm64"): ("aarch64-apple-darwin", "f7c7e11eb2e07f006e532a8aaac77b32f4527d305ac386c0c633ca6133d35ca9"),
}


class HTTPSOnly(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if not newurl.startswith("https://"):
            raise ValueError("Non-HTTPS redirect rejected")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def download(url, dest, expected):
    opener = urllib.request.build_opener(HTTPSOnly())
    digest = hashlib.sha256()
    with opener.open(url, timeout=60) as response, dest.open("xb") as out:
        while chunk := response.read(1024 * 1024):
            digest.update(chunk)
            out.write(chunk)
    if digest.hexdigest() != expected:
        raise ValueError(f"SHA256 mismatch: {url}")
    print(f"SHA256 verified: {url}", flush=True)


def ordinary_directory(path):
    info = path.lstat()
    if not stat.S_ISDIR(info.st_mode) or info.st_mode & 0o022:
        raise ValueError(f"Unsafe directory: {path}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--plan", action="store_true")
    mode.add_argument("--install", action="store_true")
    args = parser.parse_args()
    host, pin = HOSTS[(platform.system(), platform.machine())]
    toolchain = f"{RUST}-{host}"
    init_url = f"{BASE}/rustup/archive/{RUSTUP}/{host}/rustup-init"
    manifest_url = f"{BASE}/dist/channel-rust-{RUST}.toml"
    print(f"Rustup: {RUSTUP} ({host})")
    print(f"Rust: {toolchain}; target: {TARGET}")
    print(f"Bootstrap URL: {init_url}")
    print(f"Bootstrap SHA256: {pin}")
    print(f"Manifest URL: {manifest_url}")
    print(f"Manifest SHA256: {MANIFEST}")
    print("Destination: .sandbox/rust-setup-<unique-id>; no persistent PATH changes.")
    if not args.install:
        print("PLAN ONLY: no writes or downloads.")
        return
    if os.geteuid() == 0:
        raise ValueError("Run as a standard user, not root")
    root = Path(__file__).absolute().parent
    for directory in (root, *root.parents):
        ordinary_directory(directory)
    sandbox = root / ".sandbox"
    sandbox.mkdir(mode=0o700, exist_ok=True)
    ordinary_directory(sandbox)
    if sandbox.stat().st_uid != os.geteuid() or stat.S_IMODE(sandbox.stat().st_mode) != 0o700:
        raise ValueError("Expected a private user-owned .sandbox directory (0700)")
    run = sandbox / f"rust-setup-{uuid.uuid4().hex}"
    run.mkdir(mode=0o700)
    print(f"Retained run: {run}", flush=True)
    init = run / "rustup-init"
    download(init_url, init, pin)
    download(manifest_url, run / "channel.toml", MANIFEST)
    init.chmod(0o700)
    env = dict(os.environ)
    env.update(CARGO_HOME=str(run / "cargo"), RUSTUP_HOME=str(run / "rustup"),
               RUSTUP_DIST_SERVER=BASE, RUSTUP_UPDATE_ROOT=f"{BASE}/rustup",
               RUSTUP_AUTO_INSTALL="0")
    env.pop("RUSTUP_TOOLCHAIN", None)

    def invoke(*argv, capture=False):
        return subprocess.run([str(a) for a in argv], env=env, cwd=run,
                              check=True, text=True, capture_output=capture)

    invoke(init, "-y", "--no-modify-path", "--default-host", host,
           "--default-toolchain", "none", "--profile", "minimal")
    rustup = run / "cargo/bin/rustup"
    invoke(rustup, "set", "auto-self-update", "disable")
    invoke(rustup, "toolchain", "install", toolchain, "--profile", "minimal", "--target", TARGET)
    invoke(rustup, "default", toolchain)
    rustc = run / "rustup/toolchains" / toolchain / "bin/rustc"
    version = invoke(rustc, "--version", capture=True).stdout.strip()
    if not version.startswith(f"rustc {RUST} "):
        raise ValueError("Unexpected compiler version")
    module = run / "hello_rust.wasm"
    invoke(rustc, "--target", TARGET, root / "hello_rust.rs", "-o", module)
    with module.open("rb") as binary:
        if binary.read(8) != bytes.fromhex("0061736d01000000"):
            raise ValueError("Unexpected WASM header")
    receipt = dict(status="PASS", run=str(run), rustup=RUSTUP, rust=RUST,
                   host=host, target=TARGET, bootstrapSha256=pin, manifestSha256=MANIFEST,
                   smoke="compiled WASM; runtime not tested by installer")
    with (run / "result.json").open("x", encoding="utf-8") as out:
        json.dump(receipt, out, indent=2)
    print(f"PASS: {version}; built {module}")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, KeyError, subprocess.SubprocessError) as error:
        print(f"Rust setup failed: {error}", file=sys.stderr)
        sys.exit(1)
