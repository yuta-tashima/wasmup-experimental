#!/usr/bin/env python3
"""Plan or install pinned Zig in a private, retained run for the native host."""

import argparse
from contextlib import contextmanager
import hashlib
import json
import lzma
import os
from pathlib import Path, PurePosixPath
import platform
import re
import shutil
import stat
import subprocess
import sys
import tarfile
import tempfile
import unicodedata
import urllib.request
from urllib.parse import urlsplit
import zipfile

ROOT = Path(__file__).absolute().parent
BLOCK_SIZE = 1024 ** 2
MAX_CONTENT = 1024 * BLOCK_SIZE
MAX_TAR = MAX_CONTENT + 128 * BLOCK_SIZE  # includes TAR headers and padding
MAX_ENTRIES = 100_000
MAX_WASM = 16 * BLOCK_SIZE
WINDOWS_DEVICE = re.compile(r"(?:CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|(?:COM|LPT)[1-9¹²³])", re.IGNORECASE)
SHORT_ALIAS = re.compile(r"~[0-9]+(?:\.|$)")


class HTTPSOnly(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        require_https(newurl)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def require_https(url):
    if urlsplit(url).scheme != "https":
        raise ValueError("HTTPS required for Zig archives")


def copy_bounded(source, target, limit):
    total = 0
    while chunk := source.read(min(BLOCK_SIZE, limit - total + 1)):
        total += len(chunk)
        if total > limit:
            raise ValueError("Input exceeds size limit")
        target.write(chunk)
    return total


def download(asset, destination):
    require_https(asset["url"])
    opener = urllib.request.build_opener(HTTPSOnly())
    with opener.open(asset["url"], timeout=180) as response, destination.open("xb") as target:
        require_https(response.url)
        if copy_bounded(response, target, asset["size"]) != asset["size"]:
            raise ValueError("Downloaded archive size differs from the pin")


def safe_name(name, top):
    parts = name.removesuffix("/").split("/")
    if len(name) > 1024 or parts[0] != top:
        raise ValueError(f"Unexpected archive root or path length: {name!r}")
    for part in parts:
        if (not part or len(part) > 255 or part.endswith((" ", ".")) or not part.isprintable()
                or any(c in '\\:<>|?*"' for c in part)
                or WINDOWS_DEVICE.fullmatch(part.split(".", 1)[0].rstrip(" "))
                or SHORT_ALIAS.search(part)):
            raise ValueError(f"Unsafe archive path: {name!r}")
    return "/".join(parts)


@contextmanager
def open_archive(stream, archive_format, scratch):
    if archive_format == "zip":
        with zipfile.ZipFile(stream) as archive:
            yield archive
    elif archive_format == "tar.xz":
        # Cap the entire decompressed stream, including TAR metadata, before parsing it.
        with (lzma.LZMAFile(stream, format=lzma.FORMAT_XZ) as compressed,
              tempfile.TemporaryFile(dir=scratch) as tar):
            copy_bounded(compressed, tar, MAX_TAR)
            tar.seek(0)
            with tarfile.open(fileobj=tar, mode="r:") as archive:
                yield archive
    else:
        raise ValueError(f"Unsupported Zig archive format: {archive_format}")


def inspect_archive(archive, top):
    is_zip = isinstance(archive, zipfile.ZipFile)
    entries = {}
    spellings = {}
    total = 0
    for member in (archive.infolist() if is_zip else archive):
        if is_zip:
            # orig_filename preserves separators and NULs that ZipInfo can strip or rewrite.
            name = safe_name(member.orig_filename, top)
            mode = member.external_attr >> 16
            kind = stat.S_IFMT(mode)
            directory = (member.is_dir() or kind == stat.S_IFDIR
                         or bool(member.external_attr & stat.FILE_ATTRIBUTE_DIRECTORY))
            reparse = member.external_attr & stat.FILE_ATTRIBUTE_REPARSE_POINT
            if (kind not in (0, stat.S_IFDIR if directory else stat.S_IFREG) or reparse
                    or member.flag_bits & 1):
                raise ValueError(f"ZIP link, special file or encrypted entry: {name}")
            size = member.file_size
        else:
            name = safe_name(member.name, top)
            directory = member.isdir()
            mode, size = member.mode, member.size
            if member.type not in (tarfile.DIRTYPE, tarfile.REGTYPE, tarfile.AREGTYPE) or member.sparse is not None:
                raise ValueError(f"TAR link, special file or sparse entry: {name}")

        if name in entries or len(entries) >= MAX_ENTRIES:
            raise ValueError(f"Duplicate archive entry or entry limit exceeded: {name}")
        if size < 0 or (directory and size) or (name == top and not directory):
            raise ValueError(f"Invalid archive entry: {name}")
        total += size
        if total > MAX_CONTENT:
            raise ValueError("Expanded archive content exceeds size limit")
        path = PurePosixPath(name)
        for component in (path, *path.parents[:-1]):
            spelling = str(component)
            key = unicodedata.normalize("NFC", spelling.casefold())
            if spellings.setdefault(key, spelling) != spelling:
                raise ValueError(f"Conflicting archive paths: {spellings[key]} and {spelling}")
        entries[name] = (member, directory, mode, size)

    if not entries:
        raise ValueError("Empty archive")
    for name in entries:
        for parent in PurePosixPath(name).parents:
            entry = entries.get(str(parent))
            if entry and not entry[1]:
                raise ValueError(f"Non-directory archive ancestor: {parent}")
    return entries


def extract_verified(file, destination, asset):
    with file.open("rb") as stream:
        if os.fstat(stream.fileno()).st_size != asset["size"]:
            raise ValueError("Archive size differs from the pin")
        if hashlib.file_digest(stream, "sha256").hexdigest() != asset["sha256"]:
            raise ValueError("Archive SHA256 differs from the pin")
        stream.seek(0)
        print(f"Size and SHA256 verified: {asset['archive']}", flush=True)

        with open_archive(stream, asset["format"], file.parent) as archive:
            entries = inspect_archive(archive, asset["directory"])
            open_member = archive.open if isinstance(archive, zipfile.ZipFile) else archive.extractfile
            destination.mkdir(mode=0o700)
            for name, (member, directory, mode, size) in entries.items():
                path = destination / name
                path.parent.mkdir(parents=True, exist_ok=True)
                if directory:
                    path.mkdir(exist_ok=True)
                    continue
                with open_member(member) as source, path.open("xb") as target:
                    if copy_bounded(source, target, size) != size:
                        raise ValueError(f"Truncated archive entry: {name}")
                if os.name != "nt":
                    path.chmod(0o755 if mode & 0o111 else 0o644)
            return len(entries)


def ordinary_directory(path):
    info = path.lstat()
    if not stat.S_ISDIR(info.st_mode) or getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT:
        raise ValueError(f"Redirected or invalid directory: {path}")
    return info


def sandbox_parent(root):
    for path in (root, *root.parents):
        info = ordinary_directory(path)
        if os.name != "nt" and info.st_mode & 0o022:
            raise ValueError(f"Checkout ancestor is group/world writable: {path}")
    sandbox = root / ".sandbox"
    sandbox.mkdir(mode=0o700, exist_ok=True)
    info = ordinary_directory(sandbox)
    if os.name != "nt" and (info.st_uid != os.geteuid() or stat.S_IMODE(info.st_mode) != 0o700):
        raise ValueError("Expected a private user-owned .sandbox directory (0700)")
    return sandbox


def native_host():
    machine = platform.machine().lower()
    architectures = {"amd64": "x64", "x86_64": "x64", "arm64": "arm64", "aarch64": "arm64"}
    if sys.platform not in ("win32", "linux", "darwin") or machine not in architectures or sys.maxsize < 2**32:
        raise ValueError(f"Unsupported native Zig host: {sys.platform}/{machine}")
    if sys.platform == "darwin" and machine == "x86_64":
        translated = subprocess.run(["/usr/sbin/sysctl", "-in", "sysctl.proc_translated"],
                                    capture_output=True, text=True, timeout=10)
        if translated.stdout.strip() == "1":
            raise ValueError("Use native Python instead of Rosetta for Zig installation")
    return f"{sys.platform}/{architectures[machine]}"


def require_standard_user():
    if os.name == "nt":
        import ctypes
        elevated = ctypes.windll.shell32.IsUserAnAdmin()
    else:
        elevated = os.geteuid() == 0
    if elevated:
        raise ValueError("Run Zig setup as a standard user without elevation")


def run_checked(args, env, cwd):
    result = subprocess.run([str(arg) for arg in args], env=env, cwd=cwd, capture_output=True,
                            encoding="utf-8", errors="replace", timeout=300)
    if result.returncode:
        detail = result.stderr.strip() or result.stdout.strip()
        raise ValueError(f"{args[0]} exited with code {result.returncode}: {detail}")
    return result.stdout.strip()


def isolated_env(run):
    env = {key: os.environ[key] for key in ("SystemRoot", "WINDIR") if key in os.environ}
    locations = {
        "HOME": "home", "USERPROFILE": "home", "LOCALAPPDATA": "home", "APPDATA": "home",
        "XDG_CACHE_HOME": "cache", "XDG_CONFIG_HOME": "config", "XDG_DATA_HOME": "data",
        "TEMP": "tmp", "TMP": "tmp", "TMPDIR": "tmp",
        "ZIG_LOCAL_CACHE_DIR": "local-cache", "ZIG_GLOBAL_CACHE_DIR": "global-cache",
    }
    for directory in (run / name for name in set(locations.values())):
        directory.mkdir(mode=0o700)
    env.update({key: str(run / directory) for key, directory in locations.items()})
    env["PATH"] = ""
    return env


def validate_wasm(node, module, env):
    info = module.lstat()
    if not stat.S_ISREG(info.st_mode) or not 8 < info.st_size <= MAX_WASM:
        raise ValueError("Unexpected Zig smoke output type or size")
    check = """
const bytes = require('node:fs').readFileSync(process.argv[1]);
const module = new WebAssembly.Module(bytes);
const exports = WebAssembly.Module.exports(module);
const imports = WebAssembly.Module.imports(module);
if (!exports.some(e => e.name === '_start' && e.kind === 'function') ||
    !imports.some(i => i.module === 'wasi_snapshot_preview1' && i.name === 'fd_write' && i.kind === 'function')) {
  throw new Error('Expected a WASI Preview 1 command that writes to a file descriptor');
}
"""
    run_checked([node, '-e', check, str(module)], env, module.parent)


def install(plan, node, root):
    run = Path(tempfile.mkdtemp(prefix="zig-setup-", dir=sandbox_parent(root)))
    print(f"Retained run: {run}", flush=True)
    asset = plan["asset"]
    receipt = dict(status="FAIL", host=plan["host"], version=plan["version"], target=plan["target"],
                   run=str(run), asset=asset)
    try:
        downloads = run / "downloads"
        downloads.mkdir()
        file = downloads / asset["archive"]
        download(asset, file)
        tools = run / "tools"
        receipt["entries"] = extract_verified(file, tools, asset)

        compiler = tools / asset["directory"] / ("zig.exe" if os.name == "nt" else "zig")
        env = isolated_env(run)
        version = run_checked([compiler, "version"], env, run)
        receipt["versionOutput"] = version
        if version != plan["version"]:
            raise ValueError(f"Unexpected Zig version: {version!r}")

        module = run / "hello.wasm"
        run_checked([compiler, "build-exe", root / "hello.zig", "-target", plan["target"], "-lc",
                     "--cache-dir", env["ZIG_LOCAL_CACHE_DIR"],
                     "--global-cache-dir", env["ZIG_GLOBAL_CACHE_DIR"], f"-femit-bin={module}"], env, run)
        validate_wasm(node, module, env)
        receipt.update(status="PASS", compiler=str(compiler), module=str(module),
                       smoke="compiled and validated WASI Preview 1 WebAssembly")
    except (Exception, KeyboardInterrupt) as error:
        receipt["error"] = str(error) or type(error).__name__
        raise
    finally:
        pending = run / "result.json.tmp"
        with pending.open("x", encoding="utf-8") as out:
            json.dump(receipt, out, indent=2)
            out.write("\n")
        pending.rename(run / "result.json")
    print(f"PASS: Zig {version} built {module}", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    modes = parser.add_mutually_exclusive_group(required=True)
    modes.add_argument("--plan", action="store_true")
    modes.add_argument("--install", action="store_true")
    args = parser.parse_args()
    host = native_host()
    node = shutil.which("node.exe" if os.name == "nt" else "node")
    if not node or not Path(node).is_absolute():
        raise ValueError("Node.js must be available from an absolute directory on PATH")
    env = {key: value for key, value in os.environ.items() if not key.upper().startswith("NODE_")}
    output = run_checked([node, ROOT / "zig-plan.mjs", "--plan", "--host", host], env, ROOT)
    plan = json.loads(output)
    if plan.get("host") != host or plan.get("readOnly") is not True:
        raise ValueError("Zig plan did not match the native host")
    if args.plan:
        print(output)
    else:
        require_standard_user()
        install(plan, node, ROOT)


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print(f"Zig setup failed: {error}", file=sys.stderr)
        sys.exit(1)
