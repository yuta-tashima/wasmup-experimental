#!/usr/bin/env python3
"""Isolated, experimental TinyGo setup. Explicit install only."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import platform
import re
import stat
import subprocess
import sys
import tarfile
import tempfile
import urllib.request
import zipfile

ROOT = Path(__file__).absolute().parent
LIMIT = 512 * 1024**2
EXPANDED = 4 * 1024**3
HOSTS = {("Windows", "AMD64"): "win32/x64",
         ("Linux", "x86_64"): "linux/x64",
         ("Linux", "aarch64"): "linux/arm64",
         ("Darwin", "arm64"): "darwin/arm64",
         ("Darwin", "x86_64"): "darwin/x64"}
TOPS = {"tinygo": "tinygo", "go": "go", "binaryen": "binaryen-version_133"}

class HTTPSOnly(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if not newurl.startswith("https://"):
            raise ValueError("Non-HTTPS redirect")
        return super().redirect_request(req, fp, code, msg, headers, newurl)

def copy_bounded(source, target, limit):
    total = 0
    while chunk := source.read(1024*1024):
        total += len(chunk)
        if total > limit:
            raise ValueError("Size limit exceeded")
        target.write(chunk)
    return total

def windows_curl_path():
    import ctypes

    directory = ctypes.create_unicode_buffer(32768)
    length = ctypes.windll.kernel32.GetSystemDirectoryW(directory, len(directory))
    if not 0 < length < len(directory):
        raise ValueError("TinyGo download prerequisite: cannot locate Windows System32")
    return Path(directory.value) / "curl.exe"

def require_windows_curl():
    curl = windows_curl_path()
    message = f"TinyGo download prerequisite: make the inbox Schannel curl.exe available at {curl}"
    try:
        version = subprocess.run(
            [str(curl), "--disable", "--version"], stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, shell=False, timeout=10, check=True,
        )
    except (OSError, subprocess.SubprocessError):
        raise ValueError(message) from None
    if b"Schannel" not in version.stdout.partition(b"\n")[0].split():
        raise ValueError(message)

def download_windows(asset, file):
    stage = f"HTTPS download failed for {asset['archive']}"
    command = [
        str(windows_curl_path()), "--disable", "--silent", "--fail", "--globoff",
        "--proto", "=https", "--proto-redir", "=https", "--location", "--max-redirs", "5",
        "--connect-timeout", "30", "--max-time", "180", "--max-filesize", str(LIMIT),
        "--output", "-", "--url", asset["url"],
    ]
    try:
        # Discard raw curl diagnostics, which can include proxy or signed redirect URLs.
        with file.open("xb") as out, subprocess.Popen(
            command, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, shell=False,
        ) as process:
            try:
                copy_bounded(process.stdout, out, LIMIT)
                status = process.wait(timeout=10)
            finally:
                if process.poll() is None:
                    process.kill()
                    process.wait()
    except FileExistsError:
        raise FileExistsError(f"{stage}: destination already exists") from None
    except OSError as error:
        raise ValueError(f"{stage}: {error.strerror or type(error).__name__}") from None
    except subprocess.TimeoutExpired:
        raise ValueError(f"{stage}: System32 curl.exe did not exit after closing stdout") from None
    except ValueError as error:
        raise ValueError(f"{stage}: {error}") from None
    if status:
        reason = {
            1: "unsupported protocol or option", 22: "HTTP error", 28: "transfer timed out",
            35: "TLS connection error", 47: "redirect limit exceeded",
            60: "certificate verification failed", 63: "size limit exceeded",
        }.get(status, "transfer failed")
        raise ValueError(f"{stage}: System32 curl.exe exit {status} ({reason})")

def download(asset, file):
    if not asset["url"].startswith("https://"):
        raise ValueError("HTTPS required")
    if os.name == "nt":
        download_windows(asset, file)
    else:
        with urllib.request.build_opener(HTTPSOnly()).open(asset["url"], timeout=180) as response, file.open("xb") as out:
            copy_bounded(response, out, LIMIT)
    with file.open("rb") as stream:
        if hashlib.file_digest(stream, "sha256").hexdigest() != asset["sha256"]:
            raise ValueError("SHA256 mismatch: " + asset["archive"])
    print("SHA256 verified: " + asset["archive"], flush=True)

def safe_name(name, top):
    parts = name.rstrip("/").split("/")
    if not parts or parts[0] != top or len(name) > 1024:
        raise ValueError("Unexpected archive root: " + name)
    for part in parts:
        if (part in ("", ".", "..") or part.endswith((" ", ".")) or
            any(ord(c)<32 or c in '\\:<>|?*"' for c in part) or
            re.fullmatch(r"(?i)(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])", part.split(".")[0])):
            raise ValueError("Unsafe archive path: " + name)
    return "/".join(parts)

def extract(file, dest, top, expected):
    with file.open("rb") as stream:
        if file.stat().st_size > LIMIT or hashlib.file_digest(stream,"sha256").hexdigest()!=expected:
            raise ValueError("Archive hash/size mismatch")
        stream.seek(0)
        is_zip = file.suffix == ".zip"
        with (zipfile.ZipFile(stream) if is_zip else tarfile.open(fileobj=stream, mode="r:gz")) as archive:
            entries = {}
            total = 0
            for item in (archive.infolist() if is_zip else archive):
                name = safe_name(item.filename if is_zip else item.name, top)
                directory = item.is_dir() if is_zip else item.isdir()
                mode = item.external_attr >> 16 if is_zip else item.mode
                if is_zip:
                    kind = stat.S_IFMT(mode)
                    if kind not in (0,stat.S_IFREG,stat.S_IFDIR) or item.external_attr & 0x400:
                        raise ValueError("ZIP link or special file")
                    size = item.file_size
                else:
                    if not (item.isdir() or item.isreg()) or item.sparse is not None:
                        raise ValueError("TAR link or special file: "+name)
                    size = item.size
                key = name.casefold()
                if key in entries or len(entries)>=150000 or size<0 or (directory and size):
                    raise ValueError("Duplicate or invalid archive entry: "+name)
                total += size
                if total > EXPANDED:
                    raise ValueError("Expanded size limit")
                entries[key] = (name,item,directory,mode,size)
            if not entries:
                raise ValueError("Empty archive")
            for key in entries:
                parts = key.split("/")
                for i in range(1,len(parts)):
                    parent = entries.get("/".join(parts[:i]))
                    if parent and not parent[2]:
                        raise ValueError("Non-directory ancestor")
            dest.mkdir(mode=0o700)
            for name,item,directory,mode,size in entries.values():
                path = dest / name
                path.parent.mkdir(parents=True,exist_ok=True)
                if directory:
                    path.mkdir(exist_ok=True)
                else:
                    with (archive.open(item) if is_zip else archive.extractfile(item)) as source, path.open("xb") as target:
                        if copy_bounded(source,target,size)!=size:
                            raise ValueError("Truncated entry")
                    if os.name != "nt":
                        path.chmod(0o755 if mode & 0o111 else 0o644)
            return len(entries)

def sandbox():
    for path in (ROOT,*ROOT.parents):
        info=path.lstat()
        if not stat.S_ISDIR(info.st_mode) or getattr(info,"st_file_attributes",0)&0x400 or (os.name!="nt" and info.st_mode&0o022):
            raise ValueError("Unsafe checkout ancestor")
    path=ROOT/".sandbox"
    path.mkdir(mode=0o700,exist_ok=True)
    info=path.lstat()
    if not stat.S_ISDIR(info.st_mode) or getattr(info,"st_file_attributes",0)&0x400:
        raise ValueError("Unsafe sandbox")
    if os.name!="nt" and (info.st_uid!=os.getuid() or stat.S_IMODE(info.st_mode)!=0o700):
        raise ValueError("Sandbox must be user-owned mode 700")
    return path

def run_checked(args, env, cwd):
    result=subprocess.run([str(x) for x in args],env=env,cwd=cwd,text=True,capture_output=True,timeout=180,check=False)
    if result.returncode:
        raise ValueError("Command failed: "+str(args[0])+"\n"+result.stderr)
    return result.stdout.strip()

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    modes=parser.add_mutually_exclusive_group()
    modes.add_argument("--plan",action="store_true")
    modes.add_argument("--preflight",action="store_true",help="plan plus local download prerequisite check")
    modes.add_argument("--install",action="store_true")
    args=parser.parse_args()
    host=HOSTS.get((platform.system(),platform.machine()))
    if not host or (os.name=="nt" and sys.maxsize<=2**32):
        raise ValueError("Unsupported native host")
    node= subprocess.run(["node",str(ROOT/"tinygo-plan.mjs"),"--plan"],cwd=ROOT,text=True,capture_output=True,check=True)
    plan=json.loads(node.stdout)
    if plan["host"]!=host:
        raise ValueError("Node and Python host mismatch")
    print(json.dumps(plan,indent=2),flush=True)
    if os.name == "nt" and (args.preflight or args.install):
        require_windows_curl()
    if not args.install:
        return
    if os.name!="nt" and os.getuid()==0:
        raise ValueError("Run as standard user")
    run=Path(tempfile.mkdtemp(prefix="tinygo-setup-",dir=sandbox()))
    print("Retained run: "+str(run),flush=True)
    receipt=dict(status="FAIL",host=host,run=str(run),versions=plan["versions"],assets=[])
    try:
        downloads=run/"downloads"; downloads.mkdir()
        tools=run/"tools"; tools.mkdir()
        for asset in plan["assets"]:
            file=downloads/asset["archive"]
            download(asset,file)
            count=extract(file,tools/asset["name"],TOPS[asset["name"]],asset["sha256"])
            receipt["assets"].append(dict(archive=asset["archive"],sha256=asset["sha256"],entries=count))
        suffix=".exe" if os.name=="nt" else ""
        go=tools/"go"/"go"
        tiny=tools/"tinygo"/"tinygo"
        opt=tools/"binaryen"/"binaryen-version_133"/"bin"/("wasm-opt"+suffix)
        compiler=tiny/"bin"/("tinygo"+suffix)
        overrides=dict(GOROOT=str(go),TINYGOROOT=str(tiny),WASMOPT=str(opt),
                   GOPATH=str(run/"gopath"),GOCACHE=str(run/"gocache"),
                   GOMODCACHE=str(run/"gomodcache"),GOENV="off",GOTOOLCHAIN="local",
                   GOPROXY="off",GOSUMDB="off",GOWORK="off",CGO_ENABLED="0",
                   HOME=str(run/"home"),USERPROFILE=str(run/"home"),
                   LOCALAPPDATA=str(run/"localappdata"),APPDATA=str(run/"appdata"),
                   XDG_CACHE_HOME=str(run/"cache"),XDG_CONFIG_HOME=str(run/"config"),
                   PATH=str(go/"bin")+(os.pathsep+str(Path(os.environ["SystemRoot"])/"System32") if os.name=="nt" else ""))
        blocked=set(overrides)|{"GOFLAGS","GOOS","GOARCH","TINYGOCACHE",
                               "GOPRIVATE","GONOPROXY","GONOSUMDB","GOEXPERIMENT"}
        env={k:v for k,v in os.environ.items() if k.upper() not in blocked}
        env.update(overrides)
        versions=[run_checked([go/"bin"/("go"+suffix),"version"],env,run),
                  run_checked([compiler,"version"],env,run),
                  run_checked([opt,"--version"],env,run)]
        print("\n".join(versions),flush=True)
        if not versions[0].startswith("go version go1.27.4 ") or not versions[1].startswith("tinygo version 0.44.0 ") or "go version go1.27.4" not in versions[1] or not versions[2].startswith("wasm-opt version 133"):
            raise ValueError("Unexpected tool versions")
        module=run/"hello_go.wasm"
        run_checked([compiler,"build","-target=wasi","-o",module,ROOT/"hello_go.go"],env,run)
        with module.open("rb") as stream:
            if stream.read(8)!=bytes.fromhex("0061736d01000000"):
                raise ValueError("Invalid WASM header")
        receipt.update(status="PASS",smoke="compiled WASM; runtime not tested by installer",versionOutput=versions)
        print("PASS: "+str(module),flush=True)
    except Exception as error:
        receipt["error"]=str(error)
        raise
    finally:
        with (run/"result.json").open("x",encoding="utf-8") as out:
            json.dump(receipt,out,indent=2)

if __name__=="__main__":
    try:
        main()
    except Exception as error:
        print("FAIL: "+str(error),file=sys.stderr)
        sys.exit(1)
