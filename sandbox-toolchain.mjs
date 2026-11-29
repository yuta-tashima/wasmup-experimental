import { readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

// result.json is a local installer receipt, not a signature over installed files.
export function sandboxToolchain(directory) {
  const root = resolve(directory);
  const report = JSON.parse(readFileSync(join(root, 'result.json'), 'utf8').replace(/^\uFEFF/, ''));
  const linux = report.platform === 'linux-x64';
  const mac = report.platform === 'macos-arm64';
  const posix = linux || mac;
  if (report.platform !== undefined && !posix) throw new Error('Unsupported install platform');
  if (linux && (process.platform !== 'linux' || process.arch !== 'x64')) {
    throw new Error('Linux x64 install requires a Linux x64 host');
  }
  if (mac && (process.platform !== 'darwin' || process.arch !== 'arm64')) {
    throw new Error('macOS arm64 install requires a native macOS arm64 host');
  }
  const pins = JSON.parse(readFileSync(new URL(mac ? './scripts/official-pins-macos-arm64.json' : linux ? './scripts/official-pins-linux-x64.json' : './scripts/official-pins.json', import.meta.url), 'utf8'));
  if (report.status !== 'PASS' || typeof report.run !== 'string' || resolve(report.run) !== root ||
      JSON.stringify(report.output) !== JSON.stringify(['Hello from WASMUP']) ||
      (report.cppOutput !== undefined && JSON.stringify(report.cppOutput) !== JSON.stringify(['Hello from C++ WASMUP'])) ||
      (mac && JSON.stringify(report.cppOutput) !== JSON.stringify(['Hello from C++ WASMUP'])) ||
      !Array.isArray(report.assets) || report.assets.length !== pins.assets.length ||
      !pins.assets.every(pin => report.assets.filter(asset => asset.archive === pin.archive &&
        asset.sha256 === pin.sha256 && Number.isInteger(asset.entries) && asset.entries > 0).length === 1)) {
    throw new Error('Expected a successful ' + (mac ? 'install-macos.py' : linux ? 'install-linux.py' : 'install.ps1') + ' result.json matching official pins and this run directory');
  }
  const sdkRoot = join(root, 'tools', 'wasi-sdk', mac ? 'wasi-sdk-34.0-arm64-macos' : linux ? 'wasi-sdk-34.0-x86_64-linux' : 'wasi-sdk-34.0-x86_64-windows');
  const runtimeRoot = join(root, 'tools', 'wasmtime', mac ? 'wasmtime-v50.0.1-aarch64-macos' : linux ? 'wasmtime-v50.0.1-x86_64-linux' : 'wasmtime-v50.0.1-x86_64-windows');
  for (const file of [join(sdkRoot, 'bin', posix ? 'clang' : 'clang.exe'), join(runtimeRoot, posix ? 'wasmtime' : 'wasmtime.exe'), ...(mac ? [join(sdkRoot, 'bin', 'clang++')] : [])]) {
    if (!statSync(file).isFile()) throw new Error('Missing installed tool: ' + file);
  }
  if (!statSync(join(sdkRoot, 'share', 'wasi-sysroot')).isDirectory()) throw new Error('Missing installed sysroot');
  if (!statSync(join(root, 'workspace')).isDirectory()) throw new Error('Missing install workspace');
  return { root, sdkRoot, runtimeRoot, ...(posix ? { platform: report.platform } : {}) };
}
