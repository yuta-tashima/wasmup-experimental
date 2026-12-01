#!/usr/bin/env python3
"""Plan or install pinned AssemblyScript in a private run for the native host."""

import argparse
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
import tempfile

ROOT = Path(__file__).absolute().parent
REGISTRY = "https://registry.npmjs.org/"
PINS = {
    "assemblyscript": ("0.28.21", "sha512-dlMfJ2Z0RQ+/DkQU4tR1uYulkp+sQkJt6IjjSTwdxs+XGkSfU8jmCihEP7z0Ckg3Wad9X9cmP2uSDeB62vnrnw=="),
    "binaryen": ("131.0.0-nightly.20260721", "sha512-AAQIkhfbYXh4FBObwBrlO+5L+6Rp6OOMOjh6AdT0M+GLNLyrwKWgtW+EzmizNgx9CWDfTJPfDtKoZi62QESbtg=="),
    "long": ("5.3.2", "sha512-mNAgZ1GmyNhD7AuqnTG3/VQ26o760+ZYBPKjPvugO8+nLbYfX6TVpJPseBvopbdY+qpZ/lKUnmEc1LeZYS3QAA=="),
}
NODE_MIN, NPM_MIN = 20, 10
ARCHITECTURES = {"x86_64": "x64", "aarch64": "arm64", "arm64": "arm64"}
MAX_WASM = 16 * 1024 ** 2
COMPILE_FLAGS = ("--runtime", "stub", "--use", "abort=", "--exportStart", "_start")


def ordinary(path, kind=None):
    info = path.lstat()
    if (getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
            or stat.S_IFMT(info.st_mode) not in (stat.S_IFDIR, stat.S_IFREG)
            or (kind is not None and stat.S_IFMT(info.st_mode) != kind)):
        raise ValueError(f"Redirected or invalid path: {path}")
    return info


def directory_chain(directory, *, protect_checkout=False):
    if (not directory.is_absolute() or ".." in directory.parts
            or (os.name == "nt" and not re.fullmatch(r"[A-Za-z]:", directory.drive))):
        raise ValueError(f"Expected an absolute local path: {directory}")
    for path in [*reversed(directory.parents), directory]:
        info = ordinary(path, stat.S_IFDIR)
        if protect_checkout and os.name != "nt" and info.st_mode & 0o022:
            raise ValueError(f"Checkout ancestor is group/world writable: {path}")


def read_json(data):
    def unique_object(pairs):
        result = {}
        for key, value in pairs:
            if key in result:
                raise ValueError(f"Duplicate JSON key: {key}")
            result[key] = value
        return result

    return json.loads(data.decode("utf-8"), object_pairs_hook=unique_object)


def checked_manifests(root):
    directory = root / "scripts" / "assemblyscript-toolchain"
    directory_chain(directory)
    data = {}
    for name in ("package.json", "package-lock.json"):
        file = directory / name
        ordinary(file, stat.S_IFREG)
        data[name] = file.read_bytes()
    return data, checked_pins(data)


def checked_pins(data):
    dependencies = {name: version for name, (version, _) in PINS.items()}
    project = dict(name="wasmup-assemblyscript-toolchain", version="1.0.0", dependencies=dependencies)
    manifest = read_json(data["package.json"])
    if manifest != dict(project, private=True) or manifest["private"] is not True:
        raise ValueError("Unexpected AssemblyScript package.json")

    packages = {"": project}
    records = []
    for name, (version, integrity) in PINS.items():
        entry = {
            "version": version,
            "resolved": f"{REGISTRY}{name}/-/{name}-{version}.tgz",
            "integrity": integrity,
        }
        packages[f"node_modules/{name}"] = entry
        records.append(dict(name=name, **entry))
    packages["node_modules/assemblyscript"].update(
        dependencies={"binaryen": dependencies["binaryen"], "long": "^5.2.4"},
        engines={"node": f">={NODE_MIN}", "npm": f">={NPM_MIN}"},
    )
    lock = read_json(data["package-lock.json"])
    expected = dict(name=project["name"], version=project["version"], lockfileVersion=3,
                    requires=True, packages=packages)
    if lock != expected or type(lock["lockfileVersion"]) is not int or lock["requires"] is not True:
        raise ValueError("Unexpected AssemblyScript package-lock.json schema or pins")
    return records


def plan_for(host, packages):
    system, _, arch = host.partition("/")
    if system not in ("win32", "linux", "darwin") or arch not in ("x64", "arm64"):
        raise ValueError(f"Unsupported AssemblyScript host: {host}")
    return dict(host=host, version=PINS["assemblyscript"][0], registry=REGISTRY, lockfileVersion=3,
                engines={"node": f">={NODE_MIN}", "npm": f">={NPM_MIN}"}, packages=packages,
                target="wasm32-wasi", destination=".sandbox/assemblyscript-setup-<unique-id>",
                readOnly=True)


def native_host():
    if sys.platform == "win32":
        import ctypes
        from ctypes import wintypes

        process_machine, host_machine = wintypes.USHORT(), wintypes.USHORT()
        kernel = ctypes.windll.kernel32
        detect = kernel.IsWow64Process2
        detect.argtypes = (wintypes.HANDLE, ctypes.POINTER(wintypes.USHORT), ctypes.POINTER(wintypes.USHORT))
        kernel.GetCurrentProcess.restype = wintypes.HANDLE
        if not detect(kernel.GetCurrentProcess(), ctypes.byref(process_machine), ctypes.byref(host_machine)):
            raise ctypes.WinError()
        if process_machine.value:
            raise ValueError("Use native Python instead of Windows emulation for AssemblyScript setup")
        arch = {0x8664: "x64", 0xAA64: "arm64"}.get(host_machine.value)
    elif sys.platform in ("linux", "darwin"):
        arch = ARCHITECTURES.get(os.uname().machine)
        if sys.platform == "darwin" and arch == "x64":
            translated = run_checked(["/usr/sbin/sysctl", "-in", "sysctl.proc_translated"], {}, "/")
            if translated == "1":
                raise ValueError("Use native Python instead of Rosetta for AssemblyScript setup")
    else:
        arch = None
    if arch is None or sys.maxsize < 2**32:
        raise ValueError(f"Unsupported native AssemblyScript host: {sys.platform}")
    return f"{sys.platform}/{arch}"


def require_standard_user():
    if os.name == "nt":
        import ctypes

        elevated = ctypes.windll.shell32.IsUserAnAdmin()
    else:
        elevated = os.getuid() == 0 or os.geteuid() == 0
    if elevated:
        raise ValueError("Run AssemblyScript setup as a standard user without elevation")


def trusted_file(path, expected_name):
    directory_chain(path.parent)
    if path.name != expected_name:
        raise ValueError(f"Expected an absolute path to {expected_name}: {path}")
    ordinary(path, stat.S_IFREG)
    return path


def sandbox_parent(root):
    directory_chain(root, protect_checkout=True)
    sandbox = root / ".sandbox"
    try:
        sandbox.mkdir(mode=0o700)
    except FileExistsError:
        pass
    info = ordinary(sandbox, stat.S_IFDIR)
    if os.name != "nt" and (info.st_uid != os.geteuid() or stat.S_IMODE(info.st_mode) != 0o700):
        raise ValueError("Expected a private user-owned .sandbox directory (0700)")
    return sandbox


def isolated_env(run):
    env = {}
    if os.name == "nt":
        env.update({key: os.environ[key] for key in ("SystemRoot", "WINDIR") if key in os.environ})
    for directory, keys in {
        "home": ("HOME", "USERPROFILE", "LOCALAPPDATA", "APPDATA"),
        "cache": ("XDG_CACHE_HOME",),
        "config": ("XDG_CONFIG_HOME",),
        "data": ("XDG_DATA_HOME",),
        "tmp": ("TEMP", "TMP", "TMPDIR"),
    }.items():
        location = run / directory
        location.mkdir(mode=0o700)
        env.update(dict.fromkeys(keys, str(location)))
    env["PATH"] = ""
    return env


def write_new(path, data):
    with path.open("xb") as out:
        out.write(data)


def run_checked(args, env, cwd):
    result = subprocess.run([str(arg) for arg in args], env=env, cwd=cwd, stdin=subprocess.DEVNULL,
                            capture_output=True, encoding="utf-8", errors="replace", timeout=300)
    if result.returncode:
        detail = result.stderr.strip() or result.stdout.strip()
        raise ValueError(f"{Path(args[0]).name} exited with code {result.returncode}: {detail}")
    return result.stdout.strip()


def require_version(name, version, minimum):
    match = re.fullmatch(r"([0-9]+)\.[0-9]+\.[0-9]+", version)
    if not match or int(match[1]) < minimum:
        raise ValueError(f"Expected {name} >= {minimum}, got {version!r}")


def checked_compiler(project):
    ordinary(project, stat.S_IFDIR)
    modules = project / "node_modules"
    ordinary(modules, stat.S_IFDIR)
    entries = {path.name for path in modules.iterdir()}
    if entries - {".package-lock.json"} != PINS.keys():
        raise ValueError("Expected only the three pinned packages in node_modules")
    if ".package-lock.json" in entries:
        ordinary(modules / ".package-lock.json", stat.S_IFREG)
    for name, (version, _) in PINS.items():
        package = modules / name
        ordinary(package, stat.S_IFDIR)
        directories = [package]
        while directories:
            for path in directories.pop().iterdir():
                info = ordinary(path)
                if path.name.lower() == "node_modules" or (stat.S_ISREG(info.st_mode) and info.st_nlink > 1):
                    raise ValueError(f"Unexpected nested package directory or linked file: {path}")
                if stat.S_ISDIR(info.st_mode):
                    directories.append(path)
        manifest = package / "package.json"
        ordinary(manifest, stat.S_IFREG)
        metadata = read_json(manifest.read_bytes())
        if not isinstance(metadata, dict) or metadata.get("name") != name or metadata.get("version") != version:
            raise ValueError(f"Installed package does not match {name}@{version}")
    compiler = modules / "assemblyscript" / "bin" / "asc.js"
    ordinary(compiler, stat.S_IFREG)
    return compiler


def validate_wasm(node, module, env):
    info = ordinary(module, stat.S_IFREG)
    if not 8 < info.st_size <= MAX_WASM or info.st_nlink > 1:
        raise ValueError("Unexpected AssemblyScript smoke output size or link count")
    check = """
const module = new WebAssembly.Module(require('node:fs').readFileSync(process.argv[1]));
const imports = WebAssembly.Module.imports(module);
const exports = WebAssembly.Module.exports(module);
if (imports.length !== 1 || imports[0].module !== 'wasi_snapshot_preview1' ||
    imports[0].name !== 'fd_write' || imports[0].kind !== 'function' ||
    !exports.some(e => e.name === 'memory' && e.kind === 'memory') ||
    !exports.some(e => e.name === '_start' && e.kind === 'function')) {
  throw new Error('Expected only the WASI Preview 1 fd_write import and exports memory and _start');
}
"""
    run_checked([node, "-e", check, str(module)], env, module.parent)


def install(plan, manifests, node, npm, root):
    source = root / "hello_as.ts"
    ordinary(source, stat.S_IFREG)
    source_bytes = source.read_bytes()
    run = Path(tempfile.mkdtemp(prefix="assemblyscript-setup-", dir=sandbox_parent(root)))
    print(f"Retained run: {run}", flush=True)
    receipt = dict(status="FAIL", schemaVersion=1, run=str(run), host=plan["host"], version=plan["version"],
                   target=plan["target"], packages=plan["packages"], node=str(node), npmCli=str(npm))
    try:
        env = isolated_env(run)
        project, smoke = run / "toolchain", run / "smoke"
        for directory in (project, smoke):
            directory.mkdir(mode=0o700)
        for name, data in manifests.items():
            write_new(project / name, data)
        user_config, global_config = run / "config" / "user.npmrc", run / "config" / "global.npmrc"
        for config in (user_config, global_config, project / ".npmrc"):
            write_new(config, b"")
        npm_command = [
            node, npm, f"--prefix={project}", f"--userconfig={user_config}", f"--globalconfig={global_config}",
            f"--cache={run / 'cache'}", f"--registry={REGISTRY}", "--replace-registry-host=never",
            "--strict-ssl=true", "--update-notifier=false",
        ]

        node_info = "JSON.stringify([process.platform + '/' + process.arch, process.versions.node])"
        node_host, node_version = json.loads(run_checked([node, "-p", node_info], env, project))
        if node_host != plan["host"]:
            raise ValueError(f"Node host {node_host!r} does not match native host {plan['host']!r}")
        require_version("Node.js", node_version, NODE_MIN)
        receipt["nodeVersion"] = node_version
        npm_version = run_checked([*npm_command, "--version"], env, project)
        require_version("npm", npm_version, NPM_MIN)
        receipt["npmVersion"] = npm_version
        run_checked([*npm_command, "ci", "--ignore-scripts", "--no-audit", "--no-fund",
                     "--global=false", "--workspaces=false", "--bin-links=false"], env, project)
        compiler = checked_compiler(project)

        smoke_source, config, module = smoke / source.name, smoke / "asconfig.json", smoke / "hello.wasm"
        write_new(smoke_source, source_bytes)
        write_new(config, b"{}\n")
        version = run_checked([node, compiler, "--version"], env, smoke)
        receipt["versionOutput"] = version
        if version != f"Version {plan['version']}":
            raise ValueError(f"Unexpected AssemblyScript compiler version: {version!r}")
        if os.path.lexists(module):
            raise ValueError(f"Expected a fresh smoke output path: {module}")
        run_checked([node, compiler, smoke_source, "--outFile", module, "--config", config, *COMPILE_FLAGS],
                    env, smoke)
        validate_wasm(node, module, env)
        receipt.update(status="PASS", compiler=str(compiler), module=str(module),
                       smoke="compiled and validated WASI Preview 1 WebAssembly")
    except (Exception, KeyboardInterrupt) as error:
        receipt["error"] = str(error) or type(error).__name__
        raise
    finally:
        pending = run / "result.json.tmp"
        write_new(pending, (json.dumps(receipt, indent=2) + "\n").encode("utf-8"))
        pending.rename(run / "result.json")
    print(f"PASS: AssemblyScript {receipt['version']} built {module}", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    modes = parser.add_mutually_exclusive_group(required=True)
    modes.add_argument("--plan", action="store_true")
    modes.add_argument("--install", action="store_true")
    parser.add_argument("--host", help="plan only, in platform/architecture form")
    parser.add_argument("--node", type=Path, help="absolute path to a trusted native node executable")
    parser.add_argument("--npm-cli", type=Path, help="absolute path to a trusted existing npm-cli.js")
    args = parser.parse_args()
    if args.plan and (args.node is not None or args.npm_cli is not None):
        parser.error("--node and --npm-cli are for --install")
    if args.install and (args.host is not None or args.node is None or args.npm_cli is None):
        parser.error("--install requires --node and --npm-cli and detects the native host")
    if args.install:
        require_standard_user()
        directory_chain(ROOT, protect_checkout=True)
        node = trusted_file(args.node, "node.exe" if os.name == "nt" else "node")
        npm = trusted_file(args.npm_cli, "npm-cli.js")
    manifests, packages = checked_manifests(ROOT)
    plan = plan_for(args.host if args.host is not None else native_host(), packages)
    if args.plan:
        print(json.dumps(plan, indent=2))
    else:
        install(plan, manifests, node, npm, ROOT)


if __name__ == "__main__":
    try:
        main()
    except (Exception, KeyboardInterrupt) as error:
        print(f"AssemblyScript setup failed: {error or type(error).__name__}", file=sys.stderr)
        sys.exit(1)
