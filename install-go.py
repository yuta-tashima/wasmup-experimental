#!/usr/bin/env python3
"""Explicit, isolated installation of the upstream standard Go SDK."""
import argparse
import json
import os
from pathlib import Path
import platform
import runpy
import stat
import subprocess
import sys
import tempfile

ROOT = Path(__file__).absolute().parent
PINS = json.loads((ROOT / "scripts/official-pins-go.json").read_text(encoding="utf-8"))
# Reuse existing audited, bounded HTTPS/hash/archive routines. This does not
# invoke the TinyGo installer, download TinyGo, or depend on its binaries.
ARCHIVES = runpy.run_path(str(ROOT / "install-tinygo.py"))


def native_host():
    machine = platform.machine().lower()
    names = {"amd64": "x64", "x86_64": "x64", "arm64": "arm64", "aarch64": "arm64"}
    host = f"{sys.platform}/{names.get(machine, '')}"
    if sys.maxsize < 2**32 or host not in PINS["hosts"]:
        raise ValueError("Unsupported native standard Go host")
    if os.name == "nt":
        import ctypes
        from ctypes import wintypes
        kernel = ctypes.WinDLL("kernel32", use_last_error=True)
        kernel.GetCurrentProcess.argtypes = []
        kernel.GetCurrentProcess.restype = wintypes.HANDLE
        probe = kernel.IsWow64Process2
        probe.argtypes = [wintypes.HANDLE, ctypes.POINTER(ctypes.c_ushort), ctypes.POINTER(ctypes.c_ushort)]
        probe.restype = wintypes.BOOL
        process_machine = ctypes.c_ushort()
        native_machine = ctypes.c_ushort()
        if not probe(kernel.GetCurrentProcess(), ctypes.byref(process_machine), ctypes.byref(native_machine)):
            raise ctypes.WinError(ctypes.get_last_error())
        expected = {"x64": 0x8664, "arm64": 0xaa64}[names[machine]]
        if process_machine.value or native_machine.value != expected:
            raise ValueError("Use native Windows Python, not an emulated process")
    if sys.platform == "darwin" and machine == "x86_64":
        translated = subprocess.run(
            ["/usr/sbin/sysctl", "-in", "sysctl.proc_translated"],
            capture_output=True, text=True, timeout=10,
        )
        if translated.stdout.strip() == "1":
            raise ValueError("Use native macOS Python, not Rosetta")
    node = subprocess.run(["node", "-p", "process.platform+'/'+process.arch"],
                          capture_output=True, text=True, timeout=15, check=True)
    if node.stdout.strip() != host:
        raise ValueError("Node and Python native host mismatch")
    return host


def require_standard_user():
    if os.name == "nt":
        import ctypes
        elevated = ctypes.windll.shell32.IsUserAnAdmin()
    else:
        elevated = os.geteuid() == 0
    if elevated:
        raise ValueError("Run standard Go setup without elevation")


def local_archive(path, asset):
    file = Path(path)
    if not file.is_absolute() or file.name != asset["archive"]:
        raise ValueError("--archive must be the absolute pinned archive path")
    info = file.lstat()
    if (not stat.S_ISREG(info.st_mode) or getattr(info, "st_file_attributes", 0) & 0x400
            or info.st_size != asset["size"]):
        raise ValueError("Archive is redirected, nonregular or has an unexpected size")
    return file


def install(host, asset, cached):
    require_standard_user()
    if cached:
        file = local_archive(cached, asset)
    elif os.name == "nt":
        ARCHIVES["require_windows_curl"]()
    run = Path(tempfile.mkdtemp(prefix="go-standard-setup-", dir=ARCHIVES["sandbox"]()))
    print("Retained run: " + str(run), flush=True)
    receipt = dict(schemaVersion=1, status="FAIL", host=host, version=PINS["version"],
                   sdkRoot="tools/go/go", asset=dict(archive=asset["archive"], sha256=asset["sha256"]))
    try:
        if not cached:
            downloads = run / "downloads"
            downloads.mkdir()
            file = downloads / asset["archive"]
            ARCHIVES["download"](asset, file)
        if file.stat().st_size != asset["size"]:
            raise ValueError("Pinned archive size mismatch")
        tools = run / "tools"
        tools.mkdir()
        receipt["asset"]["entries"] = ARCHIVES["extract"](file, tools / "go", "go", asset["sha256"])
        sdk = tools / "go" / "go"
        go = sdk / "bin" / ("go.exe" if os.name == "nt" else "go")
        env = {k: v for k, v in os.environ.items() if k.upper() in ("SYSTEMROOT", "WINDIR")}
        for folder in ("gocache", "gopath", "gomodcache", "tmp"):
            (run / folder).mkdir()
        env.update(GOROOT=str(sdk), GOENV="off", GOTOOLCHAIN="local", GOOS="wasip1", GOARCH="wasm",
                   CGO_ENABLED="0", GOWORK="off", GO111MODULE="off", GOPROXY="off", GOSUMDB="off",
                   GOVCS="*:off", GOCACHE=str(run/"gocache"), GOPATH=str(run/"gopath"),
                   GOMODCACHE=str(run/"gomodcache"), GOTMPDIR=str(run/"tmp"), TMP=str(run/"tmp"),
                   TEMP=str(run/"tmp"), TMPDIR=str(run/"tmp"))
        expected_host = host.replace("win32/", "windows/").replace("/x64", "/amd64")
        version = ARCHIVES["run_checked"]([go, "version"], env, run)
        if version != f"go version go{PINS['version']} {expected_host}":
            raise ValueError("Unexpected upstream Go SDK version or host")
        print(version, flush=True)
        module = run / "hello_go.wasm"
        ARCHIVES["run_checked"]([go, "build", "-trimpath", "-buildvcs=false", "-ldflags=-s -w",
                                "-o", module, ROOT / "hello_go.go"], env, run)
        with module.open("rb") as stream:
            if stream.read(8) != bytes.fromhex("0061736d01000000"):
                raise ValueError("Invalid WebAssembly header")
        receipt.update(status="PASS", smoke="compiled WASI module; runtime not tested by installer",
                       versionOutput=version)
        print("PASS: Go SDK root: " + str(sdk), flush=True)
    except Exception as error:
        receipt["error"] = type(error).__name__
        raise
    finally:
        with (run / "result.json").open("x", encoding="utf-8") as out:
            json.dump(receipt, out, indent=2)
    return run


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument("--plan", action="store_true")
    modes.add_argument("--install", action="store_true")
    parser.add_argument("--archive", help="reuse a locally retained pinned archive (install only)")
    args = parser.parse_args()
    if args.archive and not args.install:
        parser.error("--archive requires --install")
    host = native_host()
    asset = PINS["hosts"][host]
    print(json.dumps(dict(host=host, version=PINS["version"], asset=asset), indent=2), flush=True)
    if args.install:
        install(host, asset, args.archive)


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print("FAIL: " + str(error), file=sys.stderr)
        sys.exit(1)
