#!/usr/bin/env python3
"""macOS ARM64/x64 C/C++ trial; explicit install, fresh retained runs, no PATH edits."""
import argparse
import hashlib
import http.client
import json
import os
from pathlib import Path, PurePosixPath
import platform
import re
import subprocess
import sys
import tarfile
import tempfile
import time
import urllib.error
import urllib.request

ROOT = Path(__file__).resolve().parent
MANIFEST = ROOT / 'scripts' / 'official-pins-macos-arm64.json'
MAX_ARCHIVE = 512 * 1024 * 1024
MAX_CONTENT = 4 * 1024 * 1024 * 1024
DOWNLOAD_TIMEOUT = 180  # finite socket connect/read timeout, in seconds
DOWNLOAD_ATTEMPTS = 3
DOWNLOAD_RETRY_DELAY = 2
HELLO = 'Hello from WASMUP'
CPP_HELLO = 'Hello from C++ WASMUP'


class HTTPSRedirects(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if not newurl.startswith('https://'):
            raise ValueError('HTTPS redirects required')
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def native_macos_platform():
    return 'macos-x64' if sys.platform == 'darwin' and platform.machine().lower() == 'x86_64' else 'macos-arm64'


def translated():
    if sys.platform != 'darwin':
        return False
    result = subprocess.run(['/usr/sbin/sysctl', '-in', 'sysctl.proc_translated'], capture_output=True, text=True, timeout=10)
    return result.stdout.strip() == '1'


def pins(host=None):
    host = host or native_macos_platform()
    if host not in ('macos-arm64', 'macos-x64'):
        raise ValueError('Unsupported macOS pin platform')
    manifest = MANIFEST if host == 'macos-arm64' else ROOT / 'scripts' / 'official-pins-macos-x64.json'
    record = json.loads(manifest.read_text(encoding='utf-8'))
    sdk_arch = 'x86_64' if host == 'macos-x64' else 'arm64'
    runtime_arch = 'x86_64' if host == 'macos-x64' else 'aarch64'
    specs = [('wasi-sdk', '34', f'wasi-sdk-34.0-{sdk_arch}-macos', '.tar.gz',
              'WebAssembly/wasi-sdk', 'wasi-sdk-34'),
             ('wasmtime', '50.0.1', f'wasmtime-v50.0.1-{runtime_arch}-macos', '.tar.xz',
              'bytecodealliance/wasmtime', 'v50.0.1')]
    if record['schemaVersion'] != 1 or record['platform'] != host or len(record['assets']) != 2:
        raise ValueError('Invalid macOS pin manifest')
    for asset, (name, version, directory, suffix, repo, tag) in zip(record['assets'], specs):
        expected = dict(name=name, version=version, directory=directory, archive=directory + suffix,
                        url=f'https://github.com/{repo}/releases/download/{tag}/{directory}{suffix}',
                        source=f'https://github.com/{repo}/releases/expanded_assets/{tag}')
        if any(asset.get(k) != v for k, v in expected.items()) or not re.fullmatch('[0-9a-f]{64}', asset.get('sha256', '')):
            raise ValueError('Missing or invalid exact macOS asset pin')
    return record['assets']


def copy_bounded(source, target, limit):
    total = 0
    while chunk := source.read(1024 * 1024):
        total += len(chunk)
        if total > limit:
            raise ValueError('Input exceeds size limit')
        target.write(chunk)
    return total


def verify(stream, expected):
    digest = hashlib.sha256()
    size = 0
    while chunk := stream.read(1024 * 1024):
        size += len(chunk)
        if size > MAX_ARCHIVE:
            raise ValueError('Archive exceeds size limit')
        digest.update(chunk)
    if digest.hexdigest() != expected:
        raise ValueError('SHA256 mismatch; extraction refused')
    stream.seek(0)


def download(url, target):
    if not url.startswith('https://'):
        raise ValueError('HTTPS required')
    opener = urllib.request.build_opener(HTTPSRedirects())
    for attempt in range(1, DOWNLOAD_ATTEMPTS + 1):
        # A retry always starts from zero; never append to a partial response.
        target.seek(0)
        target.truncate()
        try:
            with opener.open(url, timeout=DOWNLOAD_TIMEOUT) as source:
                if not source.url.startswith('https://'):
                    raise ValueError('HTTPS required')
                copy_bounded(source, target, MAX_ARCHIVE)
            return
        except (urllib.error.URLError, TimeoutError, ConnectionError, http.client.IncompleteRead) as error:
            if isinstance(error, urllib.error.HTTPError) and error.code not in (408, 429, 500, 502, 503, 504):
                raise
            if attempt == DOWNLOAD_ATTEMPTS:
                raise
            print(f'Download attempt {attempt}/{DOWNLOAD_ATTEMPTS} failed: {error}; retrying',
                  file=sys.stderr, flush=True)
            time.sleep(DOWNLOAD_RETRY_DELAY)


def safe_name(name, top):
    parts = name.rstrip('/').split('/')
    if (not name or len(name) > 1024 or '\\' in name or ':' in name or
            any(ord(c) < 32 or ord(c) > 126 for c in name) or
            any(p in ('', '.', '..') for p in parts) or parts[0] != top):
        raise ValueError('Unsafe archive name: ' + name)
    return '/'.join(parts)


def inspect_archive(archive, top):
    nodes = {}
    total = 0
    spellings = {}
    for member in archive:
        name = safe_name(member.name, top)
        for path in [PurePosixPath(name), *PurePosixPath(name).parents]:
            spelling = str(path)
            key = spelling.casefold()
            if key in spellings and spellings[key] != spelling:
                raise ValueError('Case-conflicting archive path')
            spellings[key] = spelling
        if name in nodes or len(nodes) >= 100000:
            raise ValueError('Duplicate entry or entry limit')
        if not (member.isdir() or member.isreg() or member.issym() or member.islnk()) or member.sparse is not None:
            raise ValueError('Special or sparse entry rejected')
        if member.size < 0 or (not member.isreg() and member.size != 0):
            raise ValueError('Invalid entry size')
        total += member.size
        if total > MAX_CONTENT:
            raise ValueError('Expanded content limit')
        nodes[name] = member
    if not nodes:
        raise ValueError('Empty archive')
    for name, member in nodes.items():
        for parent in PurePosixPath(name).parents:
            if str(parent) in nodes and not nodes[str(parent)].isdir():
                raise ValueError('Non-directory archive ancestor')
        if member.issym() or member.islnk():
            resolve_link(name, nodes, top)
    return nodes


def resolve_link(name, nodes, top):
    # SDK aliases include clang++ -> clang -> clang-23. Resolve bounded chains
    # entirely from metadata; never use the destination filesystem to resolve.
    seen = set()
    for _ in range(64):
        if name in seen or name not in nodes:
            raise ValueError('Cyclic or missing internal link target')
        seen.add(name)
        member = nodes[name]
        if member.isreg():
            return name
        if not (member.issym() or member.islnk()):
            raise ValueError('Link must target a regular internal file')
        target = member.linkname
        if member.issym():
            target = str(PurePosixPath(name).parent / target)
        name = safe_name(target, top)
    raise ValueError('Link chain limit')


def extract_verified(stream, expected, destination, top):
    verify(stream, expected)
    # Preflight the entire metadata before writing any extracted content.
    with tarfile.open(fileobj=stream, mode='r:*') as archive:
        nodes = inspect_archive(archive, top)
        destination.mkdir(mode=0o700)  # must be new, never merge
        for name, member in nodes.items():
            path = destination / name
            path.parent.mkdir(parents=True, exist_ok=True)
            if member.isdir():
                path.mkdir(exist_ok=True)
            elif member.isreg():
                with archive.extractfile(member) as source, path.open('xb') as target:
                    count = copy_bounded(source, target, member.size)
                if count != member.size:
                    raise ValueError('Truncated payload')
                path.chmod(0o755 if member.mode & 0o111 else 0o644)
        for name, member in nodes.items():
            path = destination / name
            if member.issym():
                path.symlink_to(member.linkname)
            elif member.islnk():
                os.link(destination / resolve_link(name, nodes, top), path)
    return len(nodes)


def sandbox_parent(root):
    # Reject redirection and shared writable ancestors. Private runs protect
    # against other users, not a hostile process running as this same user.
    for path in [root, *root.parents]:
        if path.is_symlink() or not path.is_dir():
            raise ValueError('Redirected or invalid checkout ancestor')
        if path.stat().st_mode & 0o022:
            raise ValueError('Checkout ancestors must not be group/world writable')
    sandbox = root / '.sandbox'
    if not sandbox.exists() and not sandbox.is_symlink():
        sandbox.mkdir(mode=0o700)
    if sandbox.is_symlink() or not sandbox.is_dir() or sandbox.stat().st_mode & 0o077:
        raise ValueError('.sandbox must be a real owner-only directory (mode 700)')
    return sandbox


def run_checked(args):
    result = subprocess.run([str(a) for a in args], text=True, capture_output=True, timeout=120, check=True)
    return result.stdout.strip()


def install(assets, archive_directory=None):
    if sys.platform != 'darwin' or platform.machine().lower() not in ('arm64', 'x86_64') or translated():
        raise ValueError('Installation requires native macOS ARM64 or x64; Rosetta is unsupported')
    if assets != pins():
        raise ValueError('Install assets must match native host pins')
    run = Path(tempfile.mkdtemp(prefix='macos-c-hello-', dir=sandbox_parent(ROOT)))
    print('Retained run: ' + str(run), flush=True)
    report = dict(status='FAIL', platform=native_macos_platform(), run=str(run), assets=[], output=[])
    try:
        (run / 'downloads').mkdir()
        (run / 'tools').mkdir()
        (run / 'workspace').mkdir()
        for asset in assets:
            path = run / 'downloads' / asset['archive']
            with path.open('xb') as target:
                if archive_directory:
                    with (Path(archive_directory) / asset['archive']).open('rb') as source:
                        copy_bounded(source, target, MAX_ARCHIVE)
                else:
                    download(asset['url'], target)
            with path.open('rb') as stream:
                entries = extract_verified(stream, asset['sha256'], run / 'tools' / asset['name'], asset['directory'])
            report['assets'].append(dict(archive=asset['archive'], sha256=asset['sha256'], entries=entries))
        sdk = run / 'tools' / 'wasi-sdk' / assets[0]['directory']
        runtime = run / 'tools' / 'wasmtime' / assets[1]['directory'] / 'wasmtime'
        if not (sdk / 'share' / 'wasi-sysroot').is_dir():
            raise ValueError('Missing SDK sysroot')
        source = run / 'workspace' / 'hello.c'
        with source.open('xb') as target:
            target.write((ROOT / 'hello.c').read_bytes())
        module = run / 'workspace' / 'hello.wasm'
        report['versions'] = [run_checked([sdk / 'bin' / 'clang', '--version']), run_checked([runtime, '--version'])]
        run_checked([sdk / 'bin' / 'clang', '--target=wasm32-wasip1', '--sysroot=' + str(sdk / 'share' / 'wasi-sysroot'), source, '-o', module])
        output = run_checked([runtime, module])
        if output != HELLO:
            raise ValueError('Unexpected Hello output: ' + output)
        report['output'] = [output]
        print(output)
        cpp_source = run / 'workspace' / 'hello_cpp.cpp'
        with cpp_source.open('xb') as target:
            target.write((ROOT / 'hello_cpp.cpp').read_bytes())
        cpp_module = run / 'workspace' / 'hello_cpp.wasm'
        report['cppVersion'] = run_checked([sdk / 'bin' / 'clang++', '--version'])
        run_checked([sdk / 'bin' / 'clang++', '--target=wasm32-wasip1', '--sysroot=' + str(sdk / 'share' / 'wasi-sysroot'), cpp_source, '-o', cpp_module])
        cpp_output = run_checked([runtime, cpp_module])
        if cpp_output != CPP_HELLO:
            raise ValueError('Unexpected C++ Hello output: ' + cpp_output)
        report.update(status='PASS', cppOutput=[cpp_output])
        print(cpp_output)
    except Exception as error:
        report['error'] = str(error)
        raise
    finally:
        with (run / 'result.json').open('x', encoding='utf-8') as target:
            json.dump(report, target, indent=2)
        print('Receipt: ' + str(run / 'result.json'), flush=True)
    return run


def main():
    if sys.version_info < (3, 12):
        raise ValueError('Python 3.12 or later is required')
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument('--plan', action='store_true', help='read-only pinned asset plan; works on any host')
    modes.add_argument('--install', action='store_true', help='install and execute pinned native macOS tools')
    parser.add_argument('--archive-directory', help='reuse both exact archives instead of downloading')
    args = parser.parse_args()
    if args.archive_directory is not None and (not args.install or not args.archive_directory.strip()):
        parser.error('--archive-directory requires --install and a nonempty path')
    if not args.install and not args.plan:
        parser.print_help()
    elif args.plan:
        print(json.dumps(dict(platform=native_macos_platform(), assets=pins(), destination='.sandbox/macos-c-hello-<unique>', readOnly=True), indent=2))
    else:
        install(pins(), args.archive_directory)


if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        print('FAIL: ' + str(error), file=sys.stderr)
        sys.exit(1)
