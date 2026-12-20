import { readFileSync, statSync, lstatSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, win32 } from 'node:path';

// Version 2 paths use canonical forward-slash paths relative to result.json.
export function receiptPath(root, value, version, { external = false } = {}) {
  if (typeof value !== 'string' || !value || value.includes('\0')) return null;
  if (version === undefined || version === 1) return isAbsolute(value) && resolve(value) === value ? value : null;
  if (version !== 2 || isAbsolute(value) || win32.isAbsolute(value) || /^[A-Za-z]:/.test(value) || value.includes('\\')) return null;
  const result = resolve(root, value);
  const rel = relative(root, result);
  if (isAbsolute(rel) || (!external && rel.split(/[\\/]/)[0] === '..')) return null;
  return (rel.split(process.platform === 'win32' ? '\\' : '/').join('/') || '.') === value ? result : null;
}

export function recordedReceiptPath(root, value, version, expected, options) {
  const path = receiptPath(root, value, version, options);
  return path !== null && !relative(expected, path);
}

// result.json is a local installer receipt, not a signature over installed files.
export function sandboxToolchain(directory, { requireCpp = false } = {}) {
  const root = resolve(directory);
  const report = JSON.parse(readFileSync(join(root, 'result.json'), 'utf8').replace(/^\uFEFF/, ''));
  const linux = ['linux-x64','linux-arm64'].includes(report.platform);
  const linuxArm = report.platform === 'linux-arm64';
  const mac = ['macos-arm64','macos-x64'].includes(report.platform);
  const macIntel = report.platform === 'macos-x64';
  const posix = linux || mac;
  const windowsArm = report.platform === 'windows-arm64';
  if (windowsArm && (process.platform !== 'win32' || process.arch !== 'arm64')) throw new Error('Windows ARM64 receipt requires native Windows ARM64');
  if (report.platform === undefined && process.platform === 'win32' && process.arch === 'arm64') throw new Error('Windows x64 receipt cannot be used on ARM64');
  if (report.platform !== undefined && !posix && !windowsArm) throw new Error('Unsupported install platform');
  if (linux && (process.platform !== 'linux' || process.arch !== (linuxArm ? 'arm64' : 'x64'))) {
    throw new Error('Linux '+(linuxArm?'ARM64':'x64')+' install requires a matching Linux host');
  }
  if (mac && (process.platform !== 'darwin' || process.arch !== (macIntel ? 'x64' : 'arm64'))) {
    throw new Error('macOS install requires a native macOS '+(macIntel?'x64':'arm64')+' host');
  }
  const pins = JSON.parse(readFileSync(new URL(posix || windowsArm ? './scripts/official-pins-'+report.platform+'.json' : './scripts/official-pins.json', import.meta.url), 'utf8'));
  if (report.status !== 'PASS' || !recordedReceiptPath(root, report.run, report.schemaVersion, root) ||
      JSON.stringify(report.output) !== JSON.stringify(['Hello from WASMUP']) ||
      (report.cppOutput !== undefined && JSON.stringify(report.cppOutput) !== JSON.stringify(['Hello from C++ WASMUP'])) ||
      ((requireCpp || mac || windowsArm) && JSON.stringify(report.cppOutput) !== JSON.stringify(['Hello from C++ WASMUP'])) ||
      !Array.isArray(report.assets) || report.assets.length !== pins.assets.length ||
      !pins.assets.every(pin => report.assets.filter(asset => asset.archive === pin.archive &&
        asset.sha256 === pin.sha256 && Number.isInteger(asset.entries) && asset.entries > 0).length === 1)) {
    throw new Error('Expected a successful ' + (mac ? 'install-macos.py' : linux ? 'install-linux.py' : 'install.ps1') + ' result.json matching official pins and this run directory');
  }
  const sdkRoot = join(root, 'tools', 'wasi-sdk', mac ? 'wasi-sdk-34.0-'+(macIntel?'x86_64':'arm64')+'-macos' : linux ? 'wasi-sdk-34.0-'+(linuxArm?'arm64':'x86_64')+'-linux' : 'wasi-sdk-34.0-'+(windowsArm?'arm64':'x86_64')+'-windows');
  const runtimeRoot = join(root, 'tools', 'wasmtime', mac ? 'wasmtime-v50.0.1-'+(macIntel?'x86_64':'aarch64')+'-macos' : linux ? 'wasmtime-v50.0.1-'+(linuxArm?'aarch64':'x86_64')+'-linux' : 'wasmtime-v50.0.1-'+(windowsArm?'aarch64':'x86_64')+'-windows');
  for (const file of [join(sdkRoot, 'bin', posix ? 'clang' : 'clang.exe'), join(runtimeRoot, posix ? 'wasmtime' : 'wasmtime.exe'), ...(mac || windowsArm ? [join(sdkRoot, 'bin', windowsArm?'clang++.exe':'clang++')] : [])]) {
    if (!statSync(file).isFile()) throw new Error('Missing installed tool: ' + file);
  }
  if (!statSync(join(sdkRoot, 'share', 'wasi-sysroot')).isDirectory()) throw new Error('Missing installed sysroot');
  if (!statSync(join(root, 'workspace')).isDirectory()) throw new Error('Missing install workspace');
  return { root, sdkRoot, runtimeRoot, ...(posix || windowsArm ? { platform: report.platform } : {}) };
}


// Select only a trusted successful Rust trial; never use its rustup proxy or PATH.
const rustHosts = {
  'win32/arm64': { platform:'windows-arm64', host:'aarch64-pc-windows-msvc', pin:'58005a321c5dcb9c4457c0a13bb5d6a56a5793efaef429004edaa1db33019b59', exe:'rustc.exe' },
  'win32/x64': { platform: undefined, host: 'x86_64-pc-windows-gnu', pin: 'd2845ad914acf5add202100c0a7ddf19ab1c3e52521e12841bafff13888e49bb', exe: 'rustc.exe' },
  'linux/arm64': { platform:'linux-arm64', host:'aarch64-unknown-linux-gnu', pin:'a9c168dbea81a84671c6b7a5c1795cb0eb699020110d107ddfca427bd797e697', exe:'rustc' },
  'linux/x64': { platform: 'linux-x64', host: 'x86_64-unknown-linux-gnu', pin: '5be191e8c70a5007074254cb74d78dbfdd25cd5a61c27de7b8e5410122ec24f4', exe: 'rustc' },
  'darwin/x64': { platform:'macos-x64', host:'x86_64-apple-darwin', pin:'b9610730ddeef52765723847866fd1e3540b2bf7d5ab0c324aa143a5edf25ba0', exe:'rustc' },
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
      ((host.platform || report.schemaVersion !== undefined) && !recordedReceiptPath(root, report.run, report.schemaVersion, root)) ||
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
  if (report.status!=='PASS' || report.host!==host || !recordedReceiptPath(root, report.run, report.schemaVersion, root) ||
      !['tinygo','go','binaryen'].every(k=>report.versions?.[k]===pins[k]) ||
      report.smoke!=='compiled WASM; runtime not tested by installer' ||
      !Array.isArray(report.assets) || report.assets.length!==assets.length ||
      !assets.every(pin=>report.assets.filter(a=>a.archive===pin.archive && a.sha256===pin.sha256 && Number.isInteger(a.entries) && a.entries>0).length===1)) {
    throw new Error('Expected a successful pinned TinyGo installer receipt');
  }
  const platform = process.platform==='win32' ? undefined : process.platform==='linux' ? 'linux-'+process.arch : 'macos-'+process.arch;
  return {root,compiler,go,goRoot,tinyRoot,wasmopt,platform,version:pins.tinygo,goVersion:pins.go,binaryenVersion:pins.binaryen};
}
export function withTinyGo(selected,directory) {
  if (!selected || selected.tinygo) throw new Error('TinyGo requires one C/C++ toolchain selection');
  const tinygo=tinyGoToolchain(directory);
  if (selected.platform!==tinygo.platform) throw new Error('TinyGo and C/C++ selections must match the host');
  return {...selected,tinygo};
}

export function selectedTinyGoEnv(t, inherited) {
  const overrides={GOROOT:t.goRoot,TINYGOROOT:t.tinyRoot,WASMOPT:t.wasmopt,
    GOPATH:join(t.root,'gopath'),GOCACHE:join(t.root,'gocache'),GOMODCACHE:join(t.root,'gomodcache'),
    GOENV:'off',GOTOOLCHAIN:'local',GOPROXY:'off',GOSUMDB:'off',GOWORK:'off',CGO_ENABLED:'0',
    HOME:join(t.root,'home'),USERPROFILE:join(t.root,'home'),LOCALAPPDATA:join(t.root,'localappdata'),
    APPDATA:join(t.root,'appdata'),XDG_CACHE_HOME:join(t.root,'cache'),XDG_CONFIG_HOME:join(t.root,'config'),
    // TinyGo uses the Windows inbox cmd.exe for its upstream junction fallback.
    PATH:join(t.goRoot,'bin')+(process.platform==='win32' ? ';'+join(inherited.SystemRoot || inherited.SYSTEMROOT || 'C:\\Windows','System32') : '')};
  const blocked=new Set([...Object.keys(overrides),'GOFLAGS','GOOS','GOARCH','TINYGOCACHE','GOPRIVATE','GONOPROXY','GONOSUMDB','GOEXPERIMENT']);
  const env=Object.fromEntries(Object.entries(inherited).filter(([key])=>!blocked.has(key.toUpperCase())));
  return {...env,...overrides};
}
