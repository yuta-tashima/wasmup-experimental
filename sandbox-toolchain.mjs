import { readFileSync, statSync, lstatSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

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


// Select only a trusted successful Rust trial; never use its rustup proxy or PATH.
const rustHosts = {
  'win32/x64': { platform: undefined, host: 'x86_64-pc-windows-gnu', pin: 'd2845ad914acf5add202100c0a7ddf19ab1c3e52521e12841bafff13888e49bb', exe: 'rustc.exe' },
  'linux/x64': { platform: 'linux-x64', host: 'x86_64-unknown-linux-gnu', pin: '5be191e8c70a5007074254cb74d78dbfdd25cd5a61c27de7b8e5410122ec24f4', exe: 'rustc' },
  'darwin/arm64': { platform: 'macos-arm64', host: 'aarch64-apple-darwin', pin: 'f7c7e11eb2e07f006e532a8aaac77b32f4527d305ac386c0c633ca6133d35ca9', exe: 'rustc' },
};
export function rustToolchain(directory) {
  const host = rustHosts[process.platform + '/' + process.arch];
  if (!host) throw new Error('Unsupported Rust host');
  const root = resolve(directory);
  const compiler = join(root, 'rustup', 'toolchains', '1.99.1-' + host.host, 'bin', host.exe);
  const receipt = join(root, 'result.json');
  for (const file of [receipt, compiler]) {
    const info = lstatSync(file);
    if (!info.isFile() || info.isSymbolicLink()) throw new Error('Missing or redirected Rust file: ' + file);
    for (let path = dirname(file); ; path = dirname(path)) {
      const info = lstatSync(path);
      if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('Redirected Rust directory: ' + path);
      if (dirname(path) === path) break;
    }
  }
  const report = JSON.parse(readFileSync(receipt, 'utf8').replace(/^\uFEFF/, ''));
  if (report.status !== 'PASS' || report.rustup !== '1.29.2' || report.rust !== '1.99.1' ||
      report.host !== host.host || report.target !== 'wasm32-wasip1' ||
      (host.platform && (typeof report.run !== 'string' || resolve(report.run) !== root)) ||
      report.bootstrapSha256 !== host.pin ||
      report.manifestSha256 !== 'fb152be80975c194aa5fc684b2aec3a6e14e2b855efe2faa4e5f8ae6e590f463' ||
      report.smoke !== 'compiled WASM; runtime not tested by installer') {
    throw new Error('Expected a successful pinned Rust installer receipt');
  }
  return { root, compiler, version: report.rust, platform: host.platform };
}

export function withRust(selected, directory) {
  if (!selected || selected.rust) throw new Error('Rust requires one C/C++ toolchain selection');
  const rust = rustToolchain(directory);
  if (rust.platform !== selected.platform) throw new Error('Rust and C/C++ selections must match the host');
  return { ...selected, rust };
}

export function tinyGoToolchain(directory) {
  const host = process.platform + '/' + process.arch;
  const pins = JSON.parse(readFileSync(new URL('./scripts/official-pins-tinygo.json', import.meta.url), 'utf8'));
  const assets = pins.hosts[host];
  if (!assets) throw new Error('Unsupported TinyGo host');
  const root = resolve(directory);
  const suffix = process.platform === 'win32' ? '.exe' : '';
  const goRoot = join(root,'tools','go','go');
  const tinyRoot = join(root,'tools','tinygo','tinygo');
  const compiler = join(tinyRoot,'bin','tinygo'+suffix);
  const go = join(goRoot,'bin','go'+suffix);
  const wasmopt = join(root,'tools','binaryen','binaryen-version_133','bin','wasm-opt'+suffix);
  const receipt = join(root,'result.json');
  for (const file of [receipt, compiler, go, wasmopt]) {
    const info = lstatSync(file);
    if (!info.isFile() || info.isSymbolicLink()) throw new Error('Missing or redirected TinyGo file: '+file);
    for (let path=dirname(file); ; path=dirname(path)) {
      const info=lstatSync(path);
      if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('Redirected TinyGo directory: '+path);
      if (dirname(path)===path) break;
    }
  }
  const report=JSON.parse(readFileSync(receipt,'utf8'));
  if (report.status!=='PASS' || report.host!==host || typeof report.run!=='string' || resolve(report.run)!==root ||
      !['tinygo','go','binaryen'].every(k=>report.versions?.[k]===pins[k]) ||
      report.smoke!=='compiled WASM; runtime not tested by installer' ||
      !Array.isArray(report.assets) || report.assets.length!==assets.length ||
      !assets.every(pin=>report.assets.filter(a=>a.archive===pin.archive && a.sha256===pin.sha256 && Number.isInteger(a.entries) && a.entries>0).length===1)) {
    throw new Error('Expected a successful pinned TinyGo installer receipt');
  }
  const platform = process.platform==='win32' ? undefined : process.platform==='linux' ? 'linux-x64' : 'macos-arm64';
  return {root,compiler,go,goRoot,tinyRoot,wasmopt,platform,version:pins.tinygo,goVersion:pins.go,binaryenVersion:pins.binaryen};
}
export function withTinyGo(selected,directory) {
  if (!selected || selected.tinygo) throw new Error('TinyGo requires one C/C++ toolchain selection');
  const tinygo=tinyGoToolchain(directory);
  if (selected.platform!==tinygo.platform) throw new Error('TinyGo and C/C++ selections must match the host');
  return {...selected,tinygo};
}
