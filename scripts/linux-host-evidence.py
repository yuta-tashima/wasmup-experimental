"""Read-only CI inspection of trusted, pinned installer output; no support verdict."""
import hashlib
import pathlib
import re
import subprocess
import sys
import tarfile

if sys.platform != 'linux':
    raise SystemExit('Linux host required')
runs = list(pathlib.Path('.sandbox').glob('linux-c-hello-*'))
if len(runs) != 1:
    raise SystemExit('Expected exactly one fresh installer run')
run = runs[0]
print('sandbox mode:', oct(pathlib.Path('.sandbox').stat().st_mode & 0o777))
for archive in sorted((run / 'downloads').iterdir()):
    # Inspect metadata only, without extracting or changing upstream notices.
    with tarfile.open(archive, 'r:*') as tf:
        names = [m.name for m in tf if re.search(
            r'license|notice|copyright|copying', m.name, re.I)]
    print('Archive notice paths:', archive.name, names)

seen = set()
for path in sorted((run / 'tools').rglob('*')):
    if not path.is_file() or path.resolve() in seen:
        continue
    seen.add(path.resolve())
    with path.open('rb') as stream:
        if stream.read(4) != b'\x7fELF':
            continue
    def readelf(*flags):
        return subprocess.check_output(['readelf', *flags, str(path)], text=True)
    versions = readelf('--version-info')
    glibc = sorted(set(re.findall(r'GLIBC_(\d+(?:\.\d+)+)', versions)),
                   key=lambda s: tuple(map(int, s.split('.'))))
    needed = re.findall(r'Shared library: \[(.*?)\]', readelf('-d'))
    print('ELF:', path.relative_to(run), 'GLIBC max:', glibc[-1:] or 'none',
          'NEEDED:', needed)
    if path.name in ('clang', 'clang-23', 'wasmtime', 'wasm-ld'):
        result = subprocess.run(['ldd', str(path)], text=True, capture_output=True)
        print(result.stdout, result.stderr, 'ldd status:', result.returncode)
        if 'not found' in result.stdout:
            raise SystemExit('Missing host shared library')
for path in sorted((run / 'tools').rglob('LICENSE')):
    print('Retained LICENSE:', path.relative_to(run),
          hashlib.sha256(path.read_bytes()).hexdigest())
