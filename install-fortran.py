#!/usr/bin/env python3
"""Install only the pinned experimental native Fortran upstream tools."""
import argparse
import hashlib
import json
import os
import platform
from pathlib import Path
import re
import runpy
import shutil
import stat
import subprocess
import sys
import tempfile

ROOT = Path(__file__).absolute().parent
LOCK = ROOT / "scripts/official-pins-fortran-win-x64.json"
PINS = json.loads(LOCK.read_text(encoding="utf-8"))
COMMON = runpy.run_path(str(ROOT / "install-go.py"))
ARCHIVES = COMMON["ARCHIVES"]
POSIX_LOCK = ROOT / "scripts/official-pins-fortran-posix.json"
POSIX_PINS = json.loads(POSIX_LOCK.read_text(encoding="utf-8"))["hosts"]
SUBDIRS = {"win32/x64": "win-64", "linux/x64": "linux-64", "linux/arm64": "linux-aarch64",
           "darwin/x64": "osx-64", "darwin/arm64": "osx-arm64"}
COUNTS = {"win32/x64": 15, "linux/x64": 1, "linux/arm64": 1, "darwin/x64": 13, "darwin/arm64": 13}
MAX_OUTPUT = 16 * 1024 * 1024


def lock_path(host):
    if host not in SUBDIRS:
        raise ValueError("No native Fortran package lock for " + host)
    return LOCK if host == "win32/x64" else POSIX_LOCK


def pins_for(host):
    lock_path(host)
    return PINS if host == "win32/x64" else POSIX_PINS[host]


def lock_digest(host="win32/x64"):
    return hashlib.sha256(lock_path(host).read_text(encoding="utf-8").encode()).hexdigest()


def tool_paths(host):
    lock_path(host)
    suffix = ".exe" if host == "win32/x64" else ""
    return ("env/" + ("Library/" if suffix else "") + "bin/lfortran" + suffix,
            "tools/binaryen/binaryen-version_133/bin/wasm-as" + suffix)


def assets(host="win32/x64"):
    pins = pins_for(host)
    packages = pins["packages"]
    files = [pins["micromamba"], pins["binaryen"], *[
        dict(archive=p["fn"], url=p["url"], size=p["size"], sha256=p["sha256"])
        for p in packages]]
    subdir = SUBDIRS[host]
    if (pins["host"] != host or pins["lfortranVersion"] != "0.71.0" or pins["binaryenVersion"] != "133"
            or len(packages) != COUNTS[host] or len({p["name"] for p in packages}) != len(packages)
            or len({x["archive"] for x in files}) != len(files)
            or sum(p["name"] == "lfortran" and p["version"] == "0.71.0" for p in packages) != 1):
        raise ValueError("Unexpected Fortran package lock")
    mamba = pins["micromamba"]
    bootstrap = "micromamba-" + subdir + (".exe" if host == "win32/x64" else "")
    if (mamba["version"] != "2.10.0-0" or mamba["archive"] != bootstrap
            or mamba["url"] != "https://github.com/mamba-org/micromamba-releases/releases/download/2.10.0-0/" + bootstrap):
        raise ValueError("Unexpected micromamba pin")
    binaryen = pins["binaryen"]
    existing = json.loads((ROOT/"scripts/official-pins-tinygo.json").read_text(encoding="utf-8"))
    shared = next(a for a in existing["hosts"][host] if a["name"] == "binaryen")
    if any(binaryen[k] != shared[k] for k in ("archive", "url", "sha256")):
        raise ValueError("Unexpected Binaryen pin")
    for asset in files:
        if (not re.fullmatch(r"[a-zA-Z0-9._-]+", asset["archive"])
                or not re.fullmatch(r"[a-f0-9]{64}", asset["sha256"])
                or not isinstance(asset["size"], int) or not 0 < asset["size"] <= ARCHIVES["LIMIT"]):
            raise ValueError("Invalid Fortran asset pin")
    for package in packages:
        if (not re.fullmatch(r"https://conda\.anaconda\.org/conda-forge/(" + re.escape(subdir) + r"|noarch)/" + re.escape(package["fn"]), package["url"])
                or not re.fullmatch(r"[a-f0-9]{32}", package["md5"])):
            raise ValueError("Invalid explicit package pin")
    if sum(x["size"] for x in files) > 256 * 1024**2:
        raise ValueError("Unexpected total download size")
    return files


def host_check():
    host = COMMON["native_host"]()
    lock_path(host)
    # Fixed dependency locks were solved for these baseline virtual packages.
    # This is a prerequisite, not a claim of qualification on every OS version.
    if host.startswith("linux/"):
        libc = os.confstr("CS_GNU_LIBC_VERSION") or ""
        match = re.fullmatch(r"glibc (\d+)\.(\d+)", libc)
        if not match or not (2, 28) <= tuple(map(int, match.groups())) < (3, 0):
            raise ValueError("Fortran Linux candidate requires glibc 2.28 or later (2.x)")
    elif host.startswith("darwin/"):
        match = re.match(r"^(\d+)\.", platform.mac_ver()[0])
        if not match or int(match[1]) < 13:
            raise ValueError("Fortran macOS candidate requires macOS 13 or later")
    return host


def ordinary(path, directory=False):
    info = path.lstat()
    if ((not stat.S_ISDIR(info.st_mode) if directory else not stat.S_ISREG(info.st_mode))
            or getattr(info, "st_file_attributes", 0) & 0x400):
        raise ValueError("Redirected or nonregular cache path")
    return path


def cache_dirs(paths):
    dirs = []
    for value in paths:
        p = Path(value)
        if not p.is_absolute():
            raise ValueError("--archive-directory must be absolute")
        for parent in (p, *p.parents):
            ordinary(parent, directory=True)
        dirs.append(p)
    if len(set(dirs)) != len(dirs):
        raise ValueError("Duplicate cache directory")
    return dirs


def verify(file, asset):
    ordinary(file)
    if file.stat().st_size != asset["size"]:
        raise ValueError("Fortran asset size mismatch: " + asset["archive"])
    with file.open("rb") as stream:
        if hashlib.file_digest(stream, "sha256").hexdigest() != asset["sha256"]:
            raise ValueError("Fortran asset SHA256 mismatch: " + asset["archive"])


def stage(asset, downloads, dirs):
    target = downloads / asset["archive"]
    if dirs:
        names = [asset["archive"]]
        # Existing verified local bootstrap may use the upstream executable's
        # shorter filename; identity is checked by size and SHA-256.
        if asset["archive"] == "micromamba-win-64.exe":
            names.append("micromamba.exe")
        matches = [d / n for d in dirs for n in names if (d / n).exists()]
        if len(matches) != 1:
            raise ValueError("Expected exactly one cached " + asset["archive"])
        verify(matches[0], asset)
        with matches[0].open("rb") as src, target.open("xb") as dst:
            ARCHIVES["copy_bounded"](src, dst, asset["size"])
    else:
        ARCHIVES["download"](asset, target)
    verify(target, asset)
    return target


def isolated_env(run):
    env = {k: v for k, v in os.environ.items()
           if k.upper() in ("SYSTEMROOT", "WINDIR", "SYSTEMDRIVE", "COMSPEC")}
    for name in ("home", "tmp", "appdata", "localappdata"):
        (run / name).mkdir()
    if os.name == "nt":
        windows = Path(os.environ["SystemRoot"])
        path = str(windows/"System32") + os.pathsep + str(windows)
    else:
        path = "/usr/bin:/bin:/usr/sbin:/sbin"
    env.update(HOME=str(run/"home"), USERPROFILE=str(run/"home"),
               APPDATA=str(run/"appdata"), LOCALAPPDATA=str(run/"localappdata"),
               TMP=str(run/"tmp"), TEMP=str(run/"tmp"), TMPDIR=str(run/"tmp"),
               PATH=path)
    return env


def invoke(args, env, run, timeout=120, log=None):
    result = subprocess.run([str(x) for x in args], env=env, cwd=run,
                            capture_output=True, timeout=timeout, check=False)
    if log:
        with log.open("xb") as out:
            out.write(result.stdout + b"\n--- stderr ---\n" + result.stderr)
    if result.returncode:
        detail = result.stderr.decode("utf-8", errors="replace")[-3000:]
        raise ValueError(f"{Path(args[0]).name} failed (exit {result.returncode}): {detail}")
    return result.stdout


def install(host, dirs):
    COMMON["require_standard_user"]()
    if not dirs and os.name == "nt":
        ARCHIVES["require_windows_curl"]()
    node = shutil.which("node")
    if not node:
        raise ValueError("Native Node.js required")
    run = Path(tempfile.mkdtemp(prefix="fortran-setup-", dir=ARCHIVES["sandbox"]()))
    print("Retained run: " + str(run), flush=True)
    pins = pins_for(host)
    compiler_path, assembler_path = tool_paths(host)
    receipt = dict(schemaVersion=1, status="FAIL", host=host, lfortranVersion=pins["lfortranVersion"],
                   binaryenVersion=pins["binaryenVersion"], lockSha256=lock_digest(host),
                   compiler=compiler_path, assembler=assembler_path, packageCount=len(pins["packages"]))
    try:
        downloads = run / "downloads"
        downloads.mkdir()
        for asset in assets(host):
            stage(asset, downloads, dirs)
            print("Verified: " + asset["archive"], flush=True)
        env = isolated_env(run)
        mamba = downloads / pins["micromamba"]["archive"]
        if os.name != "nt":
            mamba.chmod(0o700)
        if invoke([mamba, "--version"], env, run).decode().strip() != pins["micromamba"]["version"].split("-")[0]:
            raise ValueError("Unexpected micromamba version")
        lock = run / "explicit-local.txt"
        lock.write_text("@EXPLICIT\n" + "".join((downloads / p["fn"]).as_uri() + "#" + p["md5"] + "\n"
                                                 for p in pins["packages"]), encoding="ascii")
        # Local-only explicit conda transaction. Pinned upstream package link
        # scripts may run with user privileges; this is not a host sandbox.
        invoke([mamba, "--no-rc", "--no-env", "create", "--offline", "--always-copy", "--yes",
                "--root-prefix", run/"mamba-root", "--prefix", run/"env", "--file", lock],
               env, run, timeout=600, log=run/"micromamba-install.log")
        tools = run / "tools"
        tools.mkdir()
        binaryen = pins["binaryen"]
        receipt["binaryenEntries"] = ARCHIVES["extract"](
            downloads / binaryen["archive"], tools/"binaryen", "binaryen-version_133", binaryen["sha256"])
        compiler = ordinary(run/compiler_path)
        assembler = ordinary(run/assembler_path)
        minimal = {k:v for k,v in env.items() if k.upper() in ("SYSTEMROOT", "WINDIR", "TMP", "TEMP", "TMPDIR")}
        compiler_version = invoke([compiler, "--version"], minimal, run).decode()
        target = r"x86_64-" if host.endswith("/x64") else r"(?:aarch64|arm64)-"
        if not re.search(r"^LFortran version: " + re.escape(pins["lfortranVersion"]) + r"\s*$", compiler_version, re.M) or not re.search(r"^Default target: " + target, compiler_version, re.M):
            raise ValueError("Unexpected LFortran version or target")
        assembler_version = invoke([assembler, "--version"], minimal, run).decode()
        if not re.match(r"^wasm-as version " + re.escape(pins["binaryenVersion"]) + r"(\s|$)", assembler_version):
            raise ValueError("Unexpected Binaryen version")
        wat = invoke([compiler, "--show-wat", ROOT/"research/fortran/hello.f90"], minimal, run)
        if not wat.lstrip().startswith(b"(module") or len(wat) > MAX_OUTPUT:
            raise ValueError("Unexpected WAT smoke output")
        (run/"hello.wat").write_bytes(wat)
        invoke([assembler, run/"hello.wat", "-o", run/"hello.wasm"], minimal, run)
        validate = ("const fs=require('node:fs');const b=fs.readFileSync(process.argv[1]);"
                    "if(!WebAssembly.validate(b))process.exit(1);const m=new WebAssembly.Module(b);"
                    "const i=WebAssembly.Module.imports(m);"
                    "if(i.some(x=>x.kind!=='function'||x.module!=='wasi_snapshot_preview1'||"
                    "!['fd_write','proc_exit'].includes(x.name)))process.exit(2);"
                    "if(!WebAssembly.Module.exports(m).some(x=>x.name==='_start'&&x.kind==='function'))process.exit(3)")
        invoke([node, "-e", validate, run/"hello.wasm"], minimal, run)
        receipt.update(status="PASS", smoke="verified core WASI module; runtime not tested by installer")
        print("PASS: Fortran compiler and assembler installed: " + str(run), flush=True)
    except Exception as error:
        receipt["error"] = type(error).__name__
        raise
    finally:
        with (run/"result.json").open("x", encoding="utf-8") as out:
            json.dump(receipt, out, indent=2)
    return run


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument("--plan", action="store_true")
    modes.add_argument("--install", action="store_true")
    parser.add_argument("--archive-directory", action="append", default=[],
                        help="absolute cache directory; repeat for a complete offline set")
    args = parser.parse_args()
    if args.archive_directory and not args.install:
        parser.error("--archive-directory requires --install")
    host = host_check()
    files = assets(host)
    print(json.dumps(dict(host=host, packageCount=len(pins_for(host)["packages"]), totalArchiveBytes=sum(x["size"] for x in files),
                          assets=files, lockSha256=lock_digest(host)), indent=2), flush=True)
    if args.install:
        install(host, cache_dirs(args.archive_directory))


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print("FAIL: " + str(error), file=sys.stderr)
        sys.exit(1)
