#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { basename, dirname, extname, join, resolve, isAbsolute, delimiter } from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, readdirSync, statSync } from 'node:fs';
import { detect as detectAdapter } from './adapters.mjs';
import { buildProject, projectToolEnv, readProjectManifest } from './project-build.mjs';
import { buildCargoProject, readCargoProject } from './cargo-project.mjs';
import { buildTinyGoProject, readTinyGoProject } from './tinygo-project.mjs';
import { buildCmakeProject, readCmakeProject, readCmakeTools } from './cmake-project.mjs';
import { sandboxToolchain, selectedTinyGoEnv, withRust, withTinyGo } from './sandbox-toolchain.mjs';
import { setupUser, userSelection } from './windows-user.mjs';
import { buildZig, checkZigVersion, withZig } from './zig-single-file.mjs';
import { buildZigProject, readZigProject } from './zig-project.mjs';
import { buildAssemblyScript, checkAssemblyScriptVersion, withAssemblyScript } from './assemblyscript-single-file.mjs';
import { buildAssemblyScriptProject, checkAssemblyScriptProjectWorkspace, readAssemblyScriptProject } from './assemblyscript-project.mjs';
import { buildPolyglotProject, polyglotManifestName, polyglotTools, readPolyglotProject, runPolyglotProject } from './polyglot-project.mjs';
import { runSelectedWasi } from './runtime.mjs';
import { buildCobol } from './cobol-experimental.mjs';
import { buildPython } from './python-single-file.mjs';
import { buildPythonProject } from './python-project.mjs';
import { buildStandardGo, selectStandardGo } from './go-standard.mjs';
import { buildFortran, fortranSource, selectFortran } from './fortran-experimental.mjs';
import { buildJavaScript, javascriptSource, selectJco } from './javascript-experimental.mjs';
import { buildLua, luaSource, luaSourcesFromReceipt } from './lua-experimental.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const sdk = join(root, '.toolchains', 'wasi-sdk', 'wasi-sdk-34.0-x86_64-windows');
const wasmtime = join(root, '.toolchains', 'wasmtime', 'wasmtime-v50.0.1-x86_64-windows');
const exe = process.platform === 'win32' ? '.exe' : '';

function executable(name, selected) {
  if (name === 'zig') return selected?.zig?.compiler ?? null;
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
  if (local && existsSync(local)) return local;
  if (name === 'wasmtime') {
    for (const dir of (process.env.PATH || '').split(delimiter)) {
      if (!isAbsolute(dir)) continue;
      const candidate = join(dir, name + exe);
      if (existsSync(candidate) && statSync(candidate).isFile()) return realpathSync(candidate);
    }
    return null;
  }
  return name;
}
export function selectedToolEnv(name, selected, inherited=process.env) {
  if (!selected) return toolEnv(name);
  if (name!=='tinygo' || !selected.tinygo) return inherited;
  return selectedTinyGoEnv(selected.tinygo, inherited);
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
  const extension = extname(file).toLowerCase();
  if (extension === '.py') return { language: 'Python', compiler: 'componentize-py', component: true };
  if (extension === '.zig') return detectAdapter(file, { zigTarget: selected?.zig?.target });
  if (['linux-x64', 'linux-arm64', 'macos-arm64', 'macos-x64','windows-arm64'].includes(selected?.platform) && !['.c', '.cpp', ...(selected.rust ? ['.rs'] : []), ...(selected.tinygo ? ['.go'] : [])].includes(extension)) return null;
  return detectAdapter(file, { sdkRoot: selected?.sdkRoot ?? sdk });
}
export function commandAvailable(name, selected) {
  const command = executable(name, selected);
  if (!command) return false;
  if (name === 'zig') {
    try { checkZigVersion(selected.zig); return true; }
    catch { return false; }
  }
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

// Easy Setup resolves and validates its checkout-local selection before calling
// this entry point. Its accepted inputs are a subset of the legacy CLI.
export function runBasicCli(args, selected, { spawn = spawnSync, expectedOutput } = {}) {
  const [action, input] = args;
  if (action === 'doctor' && args.length === 1) {
    const tools = ['clang', 'clang++', 'wasmtime'].map(name => [name, executable(name, selected)]);
    const clang = executable('clang', selected);
    tools.push(['wasm-ld', join(dirname(clang), 'wasm-ld' + extname(clang))]);
    const available = tools.map(([name, path]) => {
      const probe = spawn(path, ['--version'], { encoding: 'utf8', shell: false, timeout: 15000, env: projectToolEnv('PATH') });
      const detail = probe.error?.message ?? probe.signal ?? ('exit ' + probe.status);
      console.log(name + ': ' + (probe.status === 0 ? 'available' : 'unavailable (' + detail + ')') + ' at ' + path);
      return probe.status === 0;
    });
    console.log('Rust, TinyGo, Zig and AssemblyScript: unselected');
    return available.every(Boolean) ? 0 : 3;
  }
  const project = action === 'build-project' || action === 'run-project';
  const run = action === 'run' || action === 'run-project';
  if (args.length !== 2 || !input || (project ? basename(input) !== 'wasmup.json' :
      !['build', 'run'].includes(action) || !['.c', '.cpp', ...(run ? ['.wasm'] : [])].includes(extname(input).toLowerCase()))) {
    console.error('Use doctor, build <file.c|file.cpp>, run <file.c|file.cpp|file.wasm>, or build-project/run-project <wasmup.json>.');
    return 2;
  }
  const file = resolve(input);
  if (!existsSync(file)) { console.error('Input not found: ' + file); return 2; }
  if (run && extname(file).toLowerCase() === '.wasm' && !project) {
    return runSelectedModule(file, selected, { spawn, env: projectToolEnv(), label: 'Wasm' });
  }
  if (project) return executeProject(action, file, selected, [], { spawn, env: projectToolEnv() });
  const source = { name: basename(file, extname(file)), sources: [file], includeDirs: [] };
  let moduleFile;
  try { moduleFile = buildProject(source, selected, executable(detect(file, selected).compiler, selected), spawn); }
  catch (error) { console.error('C/C++ build failed: ' + error.message); return 1; }
  return finishSelectedBuild(moduleFile, run, selected, { spawn, env: projectToolEnv(), expectedOutput, label: 'C/C++' });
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
  let selected, rustRoot, tinygoRoot, zigRoot, asRoot, goRoot, fortranCompiler, fortranAssembler, jcoCli, jsWit, jsBackend, luaRoot;
  let guestArgs = []; const guestDirs = [];
  const positional = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--lua-root') {
      if(luaRoot||!args[i+1]||args[i+1].startsWith('--')) {console.error('--lua-root requires one absolute installer run');return 2;}
      luaRoot=args[++i];continue;
    }
    if(args[i]==='--'&&luaRoot&&positional.length===2&&positional[0]==='run'&&luaSource(positional[1])) {guestArgs=args.slice(i+1);break;}
    if (args[i] === '--' && jcoCli && positional.length === 2 && positional[0] === 'run' && javascriptSource(positional[1])) {
      guestArgs = args.slice(i + 1); break;
    }
    if (args[i] === '--' && goRoot && positional.length === 2 &&
        ((positional[0] === 'run' && extname(positional[1]).toLowerCase() === '.go') ||
         (positional[0] === 'run-project' && basename(positional[1]) === 'go.mod'))) {
      guestArgs = args.slice(i + 1);
      break;
    }
    if (args[i] === '--' && (positional.length === 2 || (positional.length > 2 && positional[0] === 'run' && positional.slice(1).every(file => ['.cob','.cbl'].includes(extname(file).toLowerCase())))) &&
        ((positional[0] === 'run-project' && [polyglotManifestName, 'pyproject.toml'].includes(basename(positional[1]))) ||
         (positional[0] === 'run' && ['.py','.cob','.cbl'].includes(extname(positional[1]).toLowerCase())))) {
      guestArgs = args.slice(i + 1);
      break;
    }
    if (args[i] === '--dir') {
      const value = args[++i];
      if (!value || value.startsWith('--')) { console.error('--dir requires host-directory::/guest-directory'); return 2; }
      const parts = value.split('::');
      if (parts.length !== 2 || !parts[0] || !parts[1].startsWith('/') || parts[1].split('/').includes('..')) { console.error('Invalid --dir mapping'); return 2; }
      try {
        const host = realpathSync(resolve(parts[0]));
        if (!statSync(host).isDirectory()) throw new Error('not a directory');
        guestDirs.push(host + '::' + parts[1]);
      } catch (error) { console.error('Invalid --dir: ' + error.message); return 2; }
      continue;
    }
    if (['--jco-cli','--js-wit','--js-backend'].includes(args[i])) {
      const option=args[i], previous=option==='--jco-cli'?jcoCli:option==='--js-wit'?jsWit:jsBackend;
      if(previous||!args[i+1]||args[i+1].startsWith('--')) {
        console.error(option+' requires one value'); return 2;
      }
      const value=args[++i];
      if(option==='--jco-cli')jcoCli=value;else if(option==='--js-wit')jsWit=value;else jsBackend=value;
      continue;
    }
    if (args[i] === '--fortran-compiler' || args[i] === '--fortran-wasm-as') {
      const option = args[i], compiler = option === '--fortran-compiler';
      if ((compiler ? fortranCompiler : fortranAssembler) || !args[i+1] || args[i+1].startsWith('--')) {
        console.error(option + ' requires one absolute executable path'); return 2;
      }
      if (compiler) fortranCompiler = args[++i]; else fortranAssembler = args[++i];
      continue;
    }
    if (args[i] === '--go-root') {
      if (goRoot || !args[i+1] || args[i+1].startsWith('--')) { console.error('--go-root requires one absolute Go SDK directory'); return 2; }
      goRoot = args[++i]; continue;
    }
    if (args[i] === '--as-root') {
      if (asRoot || !args[i + 1] || args[i + 1].startsWith('--')) { console.error('--as-root requires one directory'); return 2; }
      asRoot = args[++i]; continue;
    }
    if (args[i] === '--zig-root') {
      if (zigRoot || !args[i + 1] || args[i + 1].startsWith('--')) { console.error('--zig-root requires one directory'); return 2; }
      zigRoot = args[++i]; continue;
    }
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
  if(luaRoot) {
    if(jcoCli||jsWit||jsBackend||fortranCompiler||fortranAssembler||goRoot||asRoot||zigRoot||tinygoRoot||rustRoot){console.error('Lua cannot be combined with another language selection');return 2;}
    return executeLua(positional,selected,luaRoot,guestArgs,guestDirs);
  }
  if (jcoCli || jsWit || jsBackend) {
    if (goRoot || asRoot || zigRoot || tinygoRoot || rustRoot || fortranCompiler || fortranAssembler) {
      console.error('Jco experimental selection cannot be combined with another language tool selection'); return 2;
    }
    return executeJavaScript(positional, selected, jcoCli, jsWit, jsBackend, guestArgs, guestDirs);
  }
  if (fortranCompiler || fortranAssembler) {
    if (goRoot || asRoot || zigRoot || tinygoRoot || rustRoot) {
      console.error('Fortran experimental tool selection cannot be combined with another language tool selection'); return 2;
    }
    return executeFortran(positional, selected, fortranCompiler, fortranAssembler, guestDirs, guestArgs);
  }
  if (asRoot) {
    const [action, input] = positional;
    const assemblyScriptProject = ['build-project', 'run-project'].includes(action) &&
      positional.length === 2 && basename(resolve(input)) === 'wasmup-as.json';
    if (!(action === 'doctor' && positional.length === 1) &&
        !(['build', 'run'].includes(action) && positional.length === 2 && extname(input) === '.ts') &&
        !assemblyScriptProject) {
      console.error('--as-root requires doctor, build <file.ts>, run <file.ts>, build-project <wasmup-as.json>, or run-project <wasmup-as.json>');
      return 2;
    }
    try { selected = withAssemblyScript(selected, asRoot); }
    catch (error) { console.error('Invalid --as-root: ' + error.message); return 2; }
  }
  if (rustRoot) {
    try { selected = withRust(selected, rustRoot); }
    catch (error) { console.error('Invalid --rust-root: ' + error.message); return 2; }
  }
  if (tinygoRoot) {
    try { selected=withTinyGo(selected,tinygoRoot); }
    catch(error) { console.error('Invalid --tinygo-root: '+error.message); return 2; }
  }
  if (zigRoot) {
    try {
      selected = withZig(selected, zigRoot);
      if (positional[0] !== 'doctor') checkZigVersion(selected.zig);
    }
    catch (error) { console.error('Invalid --zig-root: ' + error.message); return 2; }
  }
  if (goRoot) return executeStandardGo(positional, selected, goRoot, guestArgs, guestDirs);
  if (guestDirs.length && !((positional.length === 2 || (positional.length > 2 && positional[0] === 'run' && positional.slice(1).every(file => ['.cob','.cbl'].includes(extname(file).toLowerCase())))) && ((positional[0] === 'run' && ['.py','.cob','.cbl'].includes(extname(positional[1]).toLowerCase())) || (positional[0] === 'run-project' && basename(positional[1]) === 'pyproject.toml')))) { console.error('--dir requires run <file.py|file.cob|file.cbl> or run-project <pyproject.toml>'); return 2; }
  return execute(positional, selected, guestArgs, guestDirs);
}
function executeLua(args, selected, root, guestArgs, guestDirs) {
  const [action,input]=args;
  const doctor=action==='doctor'&&args.length===1;
  if(!selected||(!doctor&&!(args.length===2&&['build','run'].includes(action)&&luaSource(input)))||
      (action!=='run'&&(guestArgs.length||guestDirs.length))) {
    console.error('Lua experimental requires selected common tools, --lua-root <absolute installer run>, doctor/build/run <file.lua> [--dir host::/guest] [-- guest args]');
    return 2;
  }
  let tool;
  try{tool=luaSourcesFromReceipt(root);}catch(error){console.error('Invalid Lua selection: '+error.message);return 2;}
  if(doctor){
    const ready=commandAvailable('clang',selected)&&commandAvailable('wasmtime',selected);
    console.log('Lua '+tool.version+' sources verified; compilation not tested by doctor');
    return ready?0:3;
  }
  if(!commandAvailable('clang',selected)||(action==='run'&&!commandAvailable('wasmtime',selected)))return 3;
  try{return finishSelectedBuild(buildLua(input,selected,tool),action==='run',selected,{label:'Lua experimental',guestArgs,guestDirs});}
  catch(error){console.error('Lua build failed: '+error.message);return 1;}
}

// Jco is opt-in: .ts keeps its previous AssemblyScript interpretation without this selection.
function executeJavaScript(args, selected, entry, wit, backend, guestArgs, guestDirs) {
  const [action,input]=args;
  const doctor=action==='doctor'&&args.length===1;
  const valid=args.length===2&&['build','run'].includes(action)&&javascriptSource(input);
  if(!selected||!entry||(!doctor&&(!valid||!wit||!isAbsolute(wit)))||guestDirs.length||
      (action!=='run'&&guestArgs.length)) {
    console.error('Jco experimental: select a common runtime, --jco-cli <absolute path>, --js-wit <absolute WIT file/directory>, optionally --js-backend quickjs|starlingmonkey, then doctor/build/run <file.js|file.ts>. No directory mappings yet.');
    return 2;
  }
  let tool;
  try { tool=selectJco(entry,backend); }
  catch(error) {console.error('Invalid Jco selection: '+error.message);return 2;}
  if(doctor) {
    const ready=commandAvailable('wasmtime',selected);
    console.log('Jco '+tool.version+' ('+tool.backend+'): version probe passed; componentization not tested by doctor');
    console.log('wasmtime: '+(ready?'available':'missing'));return ready?0:3;
  }
  if(action==='run'&&!commandAvailable('wasmtime',selected)) {console.error('Wasmtime is not available');return 3;}
  try {return finishSelectedBuild(buildJavaScript(input,selected,tool,wit),action==='run',selected,
    {label:'Jco experimental',guestArgs});}
  catch(error) {console.error('Jco build failed: '+error.message);return 1;}
}

// Fortran is intentionally opt-in and does not affect other language adapters.
function executeFortran(args, selected, compiler, assembler, guestDirs, guestArgs) {
  const [action,input]=args;
  const doctor=action==='doctor'&&args.length===1;
  if(!selected||!compiler||!assembler||guestDirs.length||guestArgs.length||
    (!doctor&&!(args.length===2&&['build','run'].includes(action)&&fortranSource(input)))) {
    console.error('Fortran experimental requires selected common runtime, both absolute --fortran-compiler and --fortran-wasm-as paths, and doctor/build/run <file.f|file.f90>; no guest arguments or directory mappings');
    return 2;
  }
  let tool;
  try { tool=selectFortran(compiler,assembler); }
  catch(error) { console.error('Invalid Fortran tools: '+error.message); return 2; }
  if(doctor) {
    const ready=commandAvailable('wasmtime',selected);
    console.log('fortran: available (experimental LFortran '+tool.version+' WAT, Binaryen '+tool.assemblerVersion+'; compilation not tested by doctor)');
    console.log('wasmtime: '+(ready?'available':'missing'));
    return ready?0:3;
  }
  if(action==='run'&&!commandAvailable('wasmtime',selected)) {
    console.error('Wasmtime is not available in the selected toolchain'); return 3;
  }
  try { return finishSelectedBuild(buildFortran(input,selected,tool),action==='run',selected,{label:'Fortran experimental'}); }
  catch(error) { console.error('Fortran build failed: '+error.message); return 1; }
}

// An explicit standard Go selection does not change the TinyGo default.
function executeStandardGo(args, selected, goRoot, guestArgs, guestDirs) {
  const [action, input] = args;
  const project = ['build-project', 'run-project'].includes(action);
  const run = action === 'run' || action === 'run-project';
  const doctor = action === 'doctor' && args.length === 1;
  const validBuild = args.length === 2 && input && (project ? basename(input) === 'go.mod' :
    ['build', 'run'].includes(action) && extname(input).toLowerCase() === '.go');
  if (!selected || (!doctor && !validBuild) || (!run && (guestDirs.length || guestArgs.length))) {
    console.error('--go-root requires --selection-file or --toolchain-root and doctor, build/run <file.go>, or build-project/run-project <go.mod>');
    return 2;
  }
  let tool;
  try { tool = selectStandardGo(goRoot); }
  catch (error) { console.error('Invalid --go-root: ' + error.message); return 2; }
  if (doctor) {
    const ready = commandAvailable('wasmtime', selected);
    console.log('standard go: available (go' + tool.version + ', WASI Preview 1 target; runtime build not tested by doctor)');
    console.log('wasmtime: ' + (ready ? 'available' : 'missing'));
    return ready ? 0 : 3;
  }
  if (run && !commandAvailable('wasmtime', selected)) {
    console.error('Wasmtime is not available in the selected toolchain');
    return 3;
  }
  try {
    const moduleFile = buildStandardGo(input, selected, tool, { project });
    return finishSelectedBuild(moduleFile, run, selected, { label: 'Standard Go', guestArgs, guestDirs });
  } catch (error) {
    console.error('Standard Go build failed: ' + error.message);
    return 1;
  }
}

function execute(args, selected, guestArgs, guestDirs = []) {
  const [action, input] = args;
  if (action === 'build-cmake' || action === 'run-cmake') {
    if (args.length !== 3 || !input || !args[2]) {
      console.error('Usage: wasmup (--toolchain-root <install-run-directory> | --selection-file <selection.json>) ' + action + ' <CMakeLists.txt> <target>');
      return 2;
    }
    if (!selected) {
      console.error(action + ' requires an existing C/C++ toolchain selected with --toolchain-root or --selection-file');
      return 2;
    }
    return executeCmake(action, input, args[2], selected);
  }
  if (action === 'build-project' || action === 'run-project') {
    if (args.length !== 2 || !input) {
      console.error('Usage: wasmup (--toolchain-root <install-run-directory> | --selection-file <selection.json>) [--rust-root <rust-run>] [--tinygo-root <tinygo-run>] [--zig-root <zig-run>] [--as-root <assemblyscript-run>] ' + action + ' <wasmup.json|Cargo.toml|go.mod|build.zig|wasmup-as.json|wasmup-polyglot.json>' +
        (action === 'run-project' ? '\nFor wasmup-polyglot.json only: append -- <guest args>' : ''));
      return 2;
    }
    if (basename(input) === 'pyproject.toml') {
      if (action === 'run-project' && !commandAvailable('wasmtime', selected)) { console.error('Wasmtime is not installed or not on PATH.'); return 3; }
      const compiler = process.env.WASMUP_COMPONENTIZE_PY;
      const wit = process.env.WASMUP_PYTHON_WIT;
      if (!compiler || !wit) { console.error('Set WASMUP_COMPONENTIZE_PY and WASMUP_PYTHON_WIT to absolute paths.'); return 3; }
      try {
        const dist = join(root, 'dist');
        mkdirSync(dist, { recursive: true });
        const out = buildPythonProject(input, mkdtempSync(join(dist, 'python-project-')), { compiler: resolve(compiler), wit: resolve(wit) });
        return action === 'run-project' ? runSelectedModule(out, selected, { label: 'Python project', guestArgs, guestDirs }) : 0;
      } catch (error) { console.error('Python project build failed: ' + error.message); return 1; }
    }
    if (!selected) {
      console.error(action + ' requires an existing C/C++ toolchain selected with --toolchain-root or --selection-file');
      return 2;
    }
    return executeProject(action, input, selected, guestArgs);
  }
  if (action === 'doctor') {
    let missing = false;
    const tools = ['linux-x64', 'linux-arm64', 'macos-arm64', 'macos-x64','windows-arm64'].includes(selected?.platform) ? ['clang', 'clang++', ...(selected.rust ? ['rustc'] : []), ...(selected.tinygo ? ['tinygo'] : []), 'wasmtime'] : ['clang', 'clang++', 'rustc', 'tinygo', 'wasmtime'];
    if (selected?.zig) tools.push('zig');
    const availability = new Map();
    for (const name of tools) {
      const available = commandAvailable(name, selected);
      availability.set(name, available);
      missing ||= !available;
      console.log(name + ': ' + (available ? 'available (' + executable(name, selected) + ')' : 'missing'));
    }
    if (selected?.assemblyScript) {
      let available = false;
      try { checkAssemblyScriptVersion(selected.assemblyScript); available = true; }
      catch (error) { console.error('AssemblyScript compiler check failed: ' + error.message); }
      availability.set('assemblyscript', available);
      console.log('assemblyscript: ' + (available ? 'available (' + selected.assemblyScript.compiler + ')' : 'missing or unavailable'));
    }
    const pythonCompiler = process.env.WASMUP_COMPONENTIZE_PY;
    const pythonWit = process.env.WASMUP_PYTHON_WIT;
    if (!pythonCompiler && !pythonWit) {
      console.log('python: not configured (optional)');
    } else {
      const probe = pythonCompiler && existsSync(pythonCompiler) ? spawnSync(pythonCompiler, ['--version'], { encoding: 'utf8', shell: false, timeout: 15000 }) : null;
      const version = probe?.status === 0 && !probe.error ? probe.stdout.trim() : '';
      const witReady = !!pythonWit && existsSync(join(pythonWit, 'deps'));
      const ready = /^componentize-py 0\.26\.0$/.test(version) && witReady && availability.get('wasmtime');
      console.log('python: ' + (ready ? 'available (' + version + ', WASI Preview 2)' : 'missing or unavailable'));
      console.log('python WIT: ' + (witReady ? 'available' : 'missing'));
      if (!ready) return 3;
    }
    if (!selected || selected.rust) {
      const ready = rustTargetAvailable(selected);
      console.log('rustc target wasm32-wasip1: ' + (ready ? 'available' : 'missing or unavailable'));
      if (selected?.rust && (!ready || !['clang', 'clang++', 'rustc', 'wasmtime'].every(name => commandAvailable(name, selected)))) return 3;
    }
    if (selected?.tinygo && !['clang','clang++','tinygo','wasmtime'].every(name=>commandAvailable(name,selected))) return 3;
    if (selected?.zig && !['clang', 'clang++', 'zig', 'wasmtime'].every(name => availability.get(name))) return 3;
    if (selected?.assemblyScript && !['clang', 'clang++', 'assemblyscript', 'wasmtime'].every(name => availability.get(name))) return 3;
    return ['linux-x64', 'linux-arm64', 'macos-arm64', 'macos-x64','windows-arm64'].includes(selected?.platform) && missing ? 3 : 0;
  }
  if (!['build', 'run'].includes(action) || !input) {
    console.error('Usage: wasmup [--toolchain-root <install-run-directory> | --selection-file <selection.json>] [--rust-root <rust-run>] [--tinygo-root <tinygo-run>] [--zig-root <zig-run>] doctor | build <file.c|file.cpp|file.rs|file.go|file.zig|file.py> | run <source-file|file.wasm>\nStandard Go (opt-in): with --toolchain-root or --selection-file, add --go-root <absolute Go SDK directory> before doctor, build/run <file.go>, or build-project/run-project <go.mod>. Without --go-root, .go retains TinyGo behavior.\nLua (experimental): with selected common tools, --lua-root <absolute installer run> doctor/build/run <file.lua> [--dir host::/guest] [-- guest args].\nJco JavaScript/TypeScript (experimental): with selected common tools, explicit --jco-cli <absolute Jco path> --js-wit <absolute WIT path> [--js-backend starlingmonkey|quickjs] doctor/build/run <file.js|file.ts> [-- <guest args>].\nFortran (experimental): use --toolchain-root or --selection-file plus --fortran-compiler <absolute lfortran> --fortran-wasm-as <absolute wasm-as> doctor/build/run <file.f|file.f90>. Single-file output only; no guest arguments or directory mappings.\nPython (optional, WASI Preview 2): set WASMUP_COMPONENTIZE_PY to the componentize-py 0.26.0 executable and WASMUP_PYTHON_WIT to its WIT directory (absolute paths). Use doctor, build-project <pyproject.toml>, run-project <pyproject.toml>, build <file.py>, or run <file.py> [--dir host-directory::/guest-directory] [-- <guest args>].\nWith a selected toolchain: --as-root <assemblyscript-run> doctor | build <file.ts> | run <file.ts> | build-project <wasmup-as.json> | run-project <wasmup-as.json>\nWith a selected toolchain: build-project <wasmup.json|Cargo.toml|go.mod|build.zig> | run-project <wasmup.json|Cargo.toml|go.mod|build.zig>\nWith selected C/C++, Rust and TinyGo toolchains: build-project <wasmup-polyglot.json> | run-project <wasmup-polyglot.json> [-- <guest args>]\nWith a selected toolchain and WASMUP_CMAKE/WASMUP_NINJA: build-cmake <CMakeLists.txt> <target> | run-cmake <CMakeLists.txt> <target>\nOpt-in setup: node cli.mjs setup-user <successful-run> [--rust-root <rust-run>] [--tinygo-root <tinygo-run>] [--user-directory <fresh-absolute-directory>]');
    return 2;
  }
  const file = resolve(input);
  if (luaSource(file)) {console.error('Lua experimental requires --toolchain-root or --selection-file plus --lua-root');return 2;}
  if (fortranSource(file)) { console.error('Fortran experimental requires --toolchain-root or --selection-file plus --fortran-compiler and --fortran-wasm-as'); return 2; }
  if (['.cob','.cbl'].includes(extname(file).toLowerCase())) {
    if (!process.env.WASMUP_COBOL_BASH) { console.error('COBOL experimental backend is not configured.'); return 3; }
    if (selected || !args.slice(1).every(file => ['.cob','.cbl'].includes(extname(file).toLowerCase()))) { console.error('COBOL experimental: local toolchain and COBOL sources only'); return 2; }
    try {
      const dist = join(root, 'dist');
      mkdirSync(dist, { recursive: true });
      const out = join(mkdtempSync(join(dist, 'cobol-')), 'program.wasm');
      buildCobol(file, out, args.slice(2));
      return action === 'run' ? runSelectedModule(out, selected, {label:'COBOL experimental',guestArgs,guestDirs}) : 0;
    } catch(error) { console.error(error.message); return 1; }
  }
  if (extname(file).toLowerCase() === '.py') {
    if (args.length !== 2) { console.error('Usage: wasmup ' + action + ' <file.py>'); return 2; }
    if (!existsSync(file)) { console.error('Input not found: ' + file); return 2; }
    if (action === 'run' && !commandAvailable('wasmtime', selected)) { console.error('Wasmtime is not installed or not on PATH.'); return 3; }
    const compiler = process.env.WASMUP_COMPONENTIZE_PY;
    const wit = process.env.WASMUP_PYTHON_WIT;
    if (!compiler || !wit) { console.error('Set WASMUP_COMPONENTIZE_PY and WASMUP_PYTHON_WIT to absolute paths.'); return 3; }
    try {
      const dist = join(root, 'dist');
      mkdirSync(dist, { recursive: true });
      const out = join(mkdtempSync(join(dist, 'python-')), basename(file, extname(file)) + '.wasm');
      buildPython(file, out, { compiler: resolve(compiler), wit: resolve(wit) });
      return action === 'run' ? runSelectedModule(out, selected, { label: 'Python', guestArgs, guestDirs }) : 0;
    } catch (error) { console.error('Python build failed: ' + error.message); return 1; }
  }
  const assemblyScriptSource = extname(file) === '.ts';
  if (assemblyScriptSource && !selected?.assemblyScript) {
    console.error(action + ' with an AssemblyScript source requires --as-root and an existing C/C++ toolchain selection');
    return 2;
  }
  if (!existsSync(file)) { console.error('Input not found: ' + file); return 2; }
  if (assemblyScriptSource) {
    return executeAssemblyScript(action === 'run', selected, () => buildAssemblyScript(file, selected.assemblyScript));
  }
  if (extname(file).toLowerCase() === '.zig') {
    if (args.length !== 2) { console.error('Usage: wasmup ' + action + ' <file.zig>'); return 2; }
    return executeZig(action, file, selected);
  }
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
function executeCmake(action, input, target, selected) {
  let project, tools;
  try {
    project = readCmakeProject(input, target);
    tools = readCmakeTools();
  } catch (error) {
    console.error('Invalid CMake build input: ' + error.message);
    return 2;
  }
  let moduleFile;
  try { moduleFile = buildCmakeProject(project, selected, tools); }
  catch (error) {
    console.error('CMake build failed: ' + error.message);
    return 1;
  }
  return finishSelectedBuild(moduleFile, action === 'run-cmake', selected);
}
function executeProject(action, input, selected, guestArgs, { spawn = spawnSync, env } = {}) {
  const manifest = basename(resolve(input));
  if (manifest === polyglotManifestName) return executePolyglotProject(action, input, selected, guestArgs);
  if (manifest === 'wasmup-as.json') return executeAssemblyScriptProject(action, input, selected);
  if (!['wasmup.json', 'Cargo.toml', 'go.mod', 'build.zig'].includes(manifest)) {
    console.error('Invalid project manifest: Expected a file named wasmup.json, Cargo.toml, go.mod, build.zig, wasmup-as.json or wasmup-polyglot.json');
    return 2;
  }
  const zig = manifest === 'build.zig';
  const rust = manifest === 'Cargo.toml';
  const go = manifest === 'go.mod';
  if (zig && !selected.zig) {
    console.error(action + ' with build.zig requires --zig-root');
    return 2;
  }
  if (rust && !selected.rust) {
    console.error(action + ' with Cargo.toml requires a Rust toolchain selected with --rust-root or a combined --selection-file');
    return 2;
  }
  if (go && selected.platform === 'windows-arm64') {
    console.error(action + ' with go.mod is unsupported on Windows ARM64 because native TinyGo is unavailable');
    return 2;
  }
  if (go && !selected.tinygo) {
    console.error(action + ' with go.mod requires a TinyGo toolchain selected with --tinygo-root or a combined --selection-file');
    return 2;
  }
  let project;
  try {
    const read = zig ? readZigProject : go ? readTinyGoProject : rust ? readCargoProject : readProjectManifest;
    project = read(input);
  } catch (error) {
    console.error('Invalid project manifest: ' + error.message);
    return 2;
  }
  let moduleFile;
  try {
    if (zig) ({ moduleFile, env } = buildZigProject(project, selected));
    else if (go) moduleFile = buildTinyGoProject(project, selected);
    else if (rust) moduleFile = buildCargoProject(project, selected);
    else moduleFile = buildProject(project, selected, executable(project.language === 'c' ? 'clang' : 'clang++', selected), spawn);
  } catch (error) {
    console.error('Project build failed: ' + error.message);
    return 1;
  }
  return finishSelectedBuild(moduleFile, action === 'run-project', selected, { spawn, env, label: zig ? 'Zig' : 'Project' });
}
function executePolyglotProject(action, input, selected, guestArgs) {
  let project, tools;
  try { project = readPolyglotProject(input); }
  catch (error) { console.error('Invalid project manifest: ' + error.message); return 2; }
  try { tools = polyglotTools(project, selected); }
  catch (error) { console.error('Invalid polyglot selection: ' + error.message); return 2; }
  let build;
  try { build = buildPolyglotProject(project, selected, tools); }
  catch (error) { console.error('Polyglot build failed: ' + error.message); return 1; }
  for (const { module, file } of build.libraries) {
    console.log('Built library ' + module + ': ' + join(build.workspace, file));
  }
  console.log('Built command: ' + join(build.workspace, build.command));
  if (action === 'build-project') return 0;
  try { return runPolyglotProject(build, tools.runtime, guestArgs); }
  catch (error) { console.error('Polyglot run failed: ' + error.message); return 1; }
}
function executeZig(action, file, selected) {
  if (!selected?.zig) {
    console.error(action + ' with a Zig source requires --zig-root and an existing C/C++ toolchain selection');
    return 2;
  }
  try {
    const { moduleFile, env } = buildZig(file, selected, detect(file, selected));
    return finishSelectedBuild(moduleFile, action === 'run', selected, { env, label: 'Zig' });
  } catch (error) {
    console.error('Zig build failed: ' + error.message);
    return 1;
  }
}
function executeAssemblyScriptProject(action, input, selected) {
  if (!selected.assemblyScript) {
    console.error(action + ' with wasmup-as.json requires --as-root');
    return 2;
  }
  let project;
  try { project = readAssemblyScriptProject(input); }
  catch (error) { console.error('Invalid project manifest: ' + error.message); return 2; }
  try { checkAssemblyScriptProjectWorkspace(project, selected.assemblyScript); }
  catch (error) { console.error('Invalid AssemblyScript project workspace: ' + error.message); return 2; }
  return executeAssemblyScript(action === 'run-project', selected,
    () => buildAssemblyScriptProject(project, selected.assemblyScript));
}
function executeAssemblyScript(run, selected, build) {
  try { checkAssemblyScriptVersion(selected.assemblyScript); }
  catch (error) { console.error('Invalid --as-root: ' + error.message); return 2; }
  try {
    const { moduleFile, env } = build();
    return finishSelectedBuild(moduleFile, run, selected, { env, label: 'AssemblyScript' });
  } catch (error) {
    console.error('AssemblyScript build failed: ' + error.message);
    return 1;
  }
}
function finishSelectedBuild(moduleFile, run, selected, options) {
  if (typeof moduleFile === 'number') return moduleFile;
  console.log('Built: ' + moduleFile);
  if (!run) return 0;
  return runSelectedModule(moduleFile, selected, options);
}
function runSelectedModule(moduleFile, selected, { env, label = 'Project', spawn = spawnSync, expectedOutput, guestArgs = [], guestDirs = [] } = {}) {
  const runtime = runSelectedWasi(label==='COBOL experimental' && process.env.WASMUP_COBOL_RUNTIME ? process.env.WASMUP_COBOL_RUNTIME : executable('wasmtime', selected), [...guestDirs.flatMap(dir => ["--dir", dir]), moduleFile, ...guestArgs], {
    cwd: dirname(moduleFile), stdio: expectedOutput === undefined ? 'inherit' : ['ignore', 'pipe', 'inherit'],
    env,
  }, spawn);
  if (runtime.error || runtime.signal) {
    console.error(label + ' run failed: ' + (runtime.error?.message ?? runtime.signal));
  }
  if (expectedOutput !== undefined && runtime.status === 0) {
    const output = runtime.stdout?.trim();
    if (output !== expectedOutput) {
      console.error(label + ' smoke output mismatch for ' + moduleFile + ': ' + JSON.stringify(output));
      return 1;
    }
    console.log(output);
  }
  return runtime.status ?? 1;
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
