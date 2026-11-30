#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, readdirSync } from 'node:fs';
import { detect as detectAdapter } from './adapters.mjs';
import { sandboxToolchain, withRust, withTinyGo } from './sandbox-toolchain.mjs';
import { setupUser, userSelection } from './windows-user.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const sdk = join(root, '.toolchains', 'wasi-sdk', 'wasi-sdk-34.0-x86_64-windows');
const wasmtime = join(root, '.toolchains', 'wasmtime', 'wasmtime-v50.0.1-x86_64-windows');
const exe = process.platform === 'win32' ? '.exe' : '';

function executable(name, selected) {
  if (selected) {
    if (name === 'rustc') return selected.rust?.compiler ?? null;
    if (name === 'tinygo') return selected.tinygo?.compiler ?? null;
    const suffix = ['linux-x64', 'linux-arm64', 'macos-arm64', 'macos-x64'].includes(selected.platform) ? '' : '.exe';
    return name === 'clang' || name === 'clang++' ? join(selected.sdkRoot, 'bin', name + suffix) :
      name === 'wasmtime' ? join(selected.runtimeRoot, 'wasmtime' + suffix) : null;
  }
  const local = (name === 'clang' || name === 'clang++') ? join(sdk, 'bin', name + exe) :
    name === 'wasmtime' ? join(wasmtime, 'wasmtime' + exe) :
    name === 'tinygo' ? join(root, '.toolchains', 'tinygo', 'v0.44.0', 'tinygo', 'bin', 'tinygo' + exe) :
    (name === 'rustc' || name === 'cargo' || name === 'rustup') ? join(root, '.toolchains', 'rust', 'cargo', 'bin', name + exe) : null;
  return local && existsSync(local) ? local : name;
}
export function selectedToolEnv(name, selected, inherited=process.env) {
  if (!selected) return toolEnv(name);
  if (name!=='tinygo' || !selected.tinygo) return inherited;
  const t=selected.tinygo;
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
function toolEnv(name) {
  if (name === 'tinygo') {
    const goRoot = join(root, '.toolchains', 'go', 'v1.27.3', 'go');
    const goBin = join(goRoot, 'bin');
    const wasmopt = join(root, '.toolchains', 'binaryen', 'binaryen-version_133', 'bin', 'wasm-opt' + exe);
    return existsSync(join(goBin, 'go' + exe))
      ? { ...process.env, GOROOT: goRoot, ...(existsSync(wasmopt) ? { WASMOPT: wasmopt } : {}), PATH: goBin + (process.platform === 'win32' ? ';' : ':') + (process.env.PATH || '') }
      : process.env;
  }
  if (name !== 'rustc' && name !== 'cargo' && name !== 'rustup') return process.env;
  const rustRoot = join(root, '.toolchains', 'rust');
  const cargoHome = join(rustRoot, 'cargo');
  const rustupHome = join(rustRoot, 'rustup');
  if (!existsSync(join(cargoHome, 'bin', 'rustc' + exe))) return process.env;
  return { ...process.env, CARGO_HOME: cargoHome, RUSTUP_HOME: rustupHome };
}
export function detect(file, selected) {
  if (['linux-x64', 'linux-arm64', 'macos-arm64', 'macos-x64','windows-arm64'].includes(selected?.platform) && !['.c', '.cpp', ...(selected.rust ? ['.rs'] : []), ...(selected.tinygo ? ['.go'] : [])].includes(extname(file).toLowerCase())) return null;
  return detectAdapter(file, { sdkRoot: selected?.sdkRoot ?? sdk });
}
export function commandAvailable(name, selected) {
  const command = executable(name, selected);
  if (!command) return false;
  const r = spawnSync(command, [name === 'tinygo' ? 'version' : '--version'], { encoding: 'utf8', shell: false, env: selectedToolEnv(name, selected) });
  if (r.error || r.status!==0) return false;
  if (name==='tinygo' && selected?.tinygo) {
    const t=selected.tinygo;
    const env=selectedToolEnv(name,selected);
    const go=spawnSync(t.go,['version'],{encoding:'utf8',shell:false,env});
    const opt=spawnSync(t.wasmopt,['--version'],{encoding:'utf8',shell:false,env});
    return r.stdout.startsWith('tinygo version '+t.version+' ') && r.stdout.includes('go version go'+t.goVersion+' ') &&
      !go.error && go.status===0 && go.stdout.startsWith('go version go'+t.goVersion+' ') &&
      !opt.error && opt.status===0 && opt.stdout.startsWith('wasm-opt version '+t.binaryenVersion+' ');
  }
  return name!=='rustc' || !selected?.rust || r.stdout.startsWith('rustc '+selected.rust.version+' ');
}
// A successful --version probe alone does not establish WASI target readiness.
export function rustTargetAvailable(selected, probe = spawnSync, readDir = readdirSync) {
  const command = executable('rustc', selected);
  if (!command) return false;
  const r = probe(command, ['--print', 'target-libdir', '--target', 'wasm32-wasip1'], {
    encoding: 'utf8', shell: false, env: selected ? process.env : toolEnv('rustc')
  });
  if (r.error || r.status !== 0 || !r.stdout?.trim()) return false;
  try {
    const libraries = readDir(r.stdout.trim());
    return ['libcore-', 'libstd-'].every(prefix =>
      libraries.some(name => name.startsWith(prefix) && name.endsWith('.rlib')));
  } catch { return false; }
}
export function main(args) {
  if (args[0] === 'setup-user') {
    try { return setupUser(args.slice(1), join(root, 'cli.mjs')); }
    catch (error) { console.error('User setup failed: ' + error.message); return 2; }
  }
  let selected, rustRoot, tinygoRoot;
  const positional = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--tinygo-root') {
      if (tinygoRoot || !args[i+1] || args[i+1].startsWith('--')) { console.error('--tinygo-root requires one directory'); return 2; }
      tinygoRoot=args[++i]; continue;
    }
    if (args[i] === '--rust-root') {
      if (rustRoot || !args[i + 1] || args[i + 1].startsWith('--')) { console.error('--rust-root requires one directory'); return 2; }
      rustRoot = args[++i]; continue;
    }
    if (!['--toolchain-root', '--selection-file'].includes(args[i])) { positional.push(args[i]); continue; }
    const option = args[i];
    if (selected || !args[i + 1] || args[i + 1].startsWith('--')) {
      console.error(option + ' requires one selection; selection options cannot be combined'); return 2;
    }
    try { selected = option === '--selection-file' ? userSelection(args[++i]) : sandboxToolchain(args[++i]); }
    catch (error) { console.error('Invalid ' + option + ': ' + error.message); return 2; }
  }
  if (rustRoot) {
    try { selected = withRust(selected, rustRoot); }
    catch (error) { console.error('Invalid --rust-root: ' + error.message); return 2; }
  }
  if (tinygoRoot) {
    try { selected=withTinyGo(selected,tinygoRoot); }
    catch(error) { console.error('Invalid --tinygo-root: '+error.message); return 2; }
  }
  return execute(positional, selected);
}
function execute(args, selected) {
  const [action, input] = args;
  if (action === 'doctor') {
    let missing = false;
    for (const name of ['linux-x64', 'linux-arm64', 'macos-arm64', 'macos-x64','windows-arm64'].includes(selected?.platform) ? ['clang', 'clang++', ...(selected.rust ? ['rustc'] : []), ...(selected.tinygo ? ['tinygo'] : []), 'wasmtime'] : ['clang', 'clang++', 'rustc', 'tinygo', 'wasmtime']) {
      const available = commandAvailable(name, selected);
      missing ||= !available;
      console.log(name + ': ' + (available ? 'available (' + executable(name, selected) + ')' : 'missing'));
    }
    if (!selected || selected.rust) {
      const ready = rustTargetAvailable(selected);
      console.log('rustc target wasm32-wasip1: ' + (ready ? 'available' : 'missing or unavailable'));
      if (selected?.rust && (!ready || !['clang', 'clang++', 'rustc', 'wasmtime'].every(name => commandAvailable(name, selected)))) return 3;
    }
    if (selected?.tinygo && !['clang','clang++','tinygo','wasmtime'].every(name=>commandAvailable(name,selected))) return 3;
    return ['linux-x64', 'linux-arm64', 'macos-arm64', 'macos-x64','windows-arm64'].includes(selected?.platform) && missing ? 3 : 0;
  }
  if (!['build', 'run'].includes(action) || !input) {
    console.error('Usage: wasmup [--toolchain-root <install-run-directory> | --selection-file <selection.json>] [--rust-root <rust-run>] [--tinygo-root <tinygo-run>] doctor | build <file.c|file.cpp|file.rs|file.go> | run <source-file|file.wasm>\nOpt-in setup: node cli.mjs setup-user <successful-run> [--rust-root <rust-run>] [--tinygo-root <tinygo-run>] [--user-directory <fresh-absolute-directory>]');
    return 2;
  }
  const file = resolve(input);
  if (!existsSync(file)) { console.error('Input not found: ' + file); return 2; }
  if (action === 'run') {
    let moduleFile = file;
    if (extname(file).toLowerCase() !== '.wasm') {
      if (!detect(file, selected)) { console.error('Unsupported source extension: ' + extname(file)); return 2; }
      const result = build(file, selected);
      if (typeof result === 'number') return result;
      moduleFile = result;
    }
    if (!commandAvailable('wasmtime', selected)) { console.error('Wasmtime is not installed or not on PATH.'); return 3; }
    const r = spawnSync(executable('wasmtime', selected), [moduleFile], { stdio: 'inherit', shell: false });
    return r.status ?? 1;
  }
  const result = build(file, selected);
  return typeof result === 'number' ? result : 0;
}
function build(file, selected) {
  const adapter = detect(file, selected);
  if (!adapter) { console.error('Unsupported source extension: ' + extname(file)); return 2; }
  if (!commandAvailable(adapter.compiler, selected)) { console.error('Required compiler missing: ' + adapter.compiler); return 3; }
  if (adapter.compiler === 'rustc' && !rustTargetAvailable(selected)) {
    console.error('Rust WASI target wasm32-wasip1 is not ready. Install it using the rustup associated with this compiler.');
    return 3;
  }
  const dist = selected ? mkdtempSync(join(selected.root, 'workspace', 'cli-')) : join(root, 'dist');
  if (!selected) mkdirSync(dist, { recursive: true });
  const out = join(dist, basename(file, extname(file)) + '.wasm');
  const r = spawnSync(executable(adapter.compiler, selected), adapter.args(out), { stdio: 'inherit', shell: false, env: selectedToolEnv(adapter.compiler, selected) });
  if (r.status === 0) console.log('Built: ' + out);
  return r.status === 0 ? out : r.status ?? 1;
}
if (process.argv[1] && realpathSync(resolve(process.argv[1])) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
