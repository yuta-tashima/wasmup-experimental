import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { main as runCli, runBasicCli } from './cli.mjs';
import { checkInstaller, checkSession, ordinaryAncestors, ordinaryPath, privateDirectory, samePath } from './easy-setup-host.mjs';
import { parseProjectManifest } from './project-build.mjs';
import { sandboxToolchain } from './sandbox-toolchain.mjs';
import { standardGoSdkFromReceipt } from './go-standard.mjs';
import { fortranToolsFromReceipt } from './fortran-experimental.mjs';
import { jcoToolsFromReceipt } from './install-javascript.mjs';
import { fortranInstallerHost, jcoInstallerHost } from './language-selection.mjs';

const windows = process.platform === 'win32';
const prefix = 'easy-c-cpp-';
const fileName = 'selection.json';
const markerName = 'ready';
const selectionFields = new Set(['version', 'toolchainRoot']);
const actions = ['doctor', 'build', 'run', 'build-project', 'run-project'];
const languages = new Map([
  ['rust', ['--rust-root', 'hello.rs', 'RUST-SETUP.md']],
  ['tinygo', ['--tinygo-root', 'hello_go.go', 'TINYGO-SETUP.md']],
  ['zig', ['--zig-root', 'hello.zig', 'ZIG-SETUP.md']],
  ['assemblyscript', ['--as-root', 'hello_as.ts', 'AS-SETUP.md']],
  ['go', ['--go-root', 'hello_go.go', 'GO-SETUP.md']],
  ['fortran', ['--fortran-compiler', 'research/fortran/hello.f90', 'FORTRAN-SETUP.md']],
  ['javascript', ['--jco-cli', 'research/javascript/console-cli.js', 'JAVASCRIPT-SETUP.md']],
  ['typescript', ['--jco-cli', 'research/javascript/console-cli.ts', 'JAVASCRIPT-SETUP.md']],
  ['lua', ['--lua-root', 'research/lua/hello.lua', 'LUA-SETUP.md']],
]);
const languageNames = [...languages.keys()].join('|');
const withUsage = '--with <' + languageNames + '> <run-or-result.json>';
const installLanguageUsage = '--install-language <' + languageNames + '> (assemblyscript requires --npm-cli <absolute-npm-cli.js>; javascript/typescript also require --npm-cli)';
const examples = [['hello.c', 'Hello from WASMUP'], ['hello_cpp.cpp', 'Hello from C++ WASMUP']];
const quote = value => "'" + value.replaceAll("'", windows ? "''" : "'\"'\"'") + "'";
const stat = path => lstatSync(path, { throwIfNoEntry: false });

export function isEasySetup(args) {
  return ['--check', '--install-c-cpp', '--select-c-cpp', '--install-language', '--selection-file', '--with', ...actions].includes(args[0]);
}

function atStage(stage, action) {
  try { return action(); }
  catch (error) { throw new Error(stage + ': ' + error.message, { cause: error }); }
}

function toolchain(run) {
  ordinaryAncestors(run);
  ordinaryPath(join(run, 'result.json'), 'file');
  const selected = sandboxToolchain(run, { requireCpp: true });
  const expected = windows ? (process.arch === 'arm64' ? 'windows-arm64' : undefined) :
    (process.platform === 'linux' ? 'linux-' : 'macos-') + process.arch;
  if (selected.platform !== expected) throw new Error('Receipt host does not match this native Node.js host: ' + run);

  ordinaryAncestors(join(run, 'workspace'));
  ordinaryAncestors(join(selected.sdkRoot, 'share', 'wasi-sysroot'));
  const suffix = windows ? '.exe' : '';
  for (const [parent, tools] of [[join(selected.sdkRoot, 'bin'), ['clang', 'clang++', 'wasm-ld']], [selected.runtimeRoot, ['wasmtime']]]) {
    ordinaryAncestors(parent);
    for (const name of tools) {
      const file = join(parent, name + suffix);
      // The verified POSIX archives contain internal aliases such as clang++.
      const target = windows ? file : realpathSync.native(file);
      const fromTools = relative(parent, target);
      if (isAbsolute(fromTools) || fromTools.split(/[\\/]/)[0] === '..') throw new Error('Tool points outside its installed directory: ' + file);
      ordinaryAncestors(dirname(target));
      ordinaryPath(target, 'file');
    }
  }
  return selected;
}

function readyValue(file, run) {
  return JSON.stringify([file, run]) + '\n';
}

function readSelection(sandbox, input) {
  const file = resolve(input);
  const directory = dirname(file);
  if (basename(file) !== fileName || !basename(directory).startsWith(prefix) || !samePath(dirname(directory), sandbox)) {
    throw new Error('Expected an Easy Setup ' + fileName + ' directly inside a ' + prefix + '* directory in ' + sandbox);
  }
  privateDirectory(directory);
  const ready = join(directory, markerName);
  ordinaryPath(ready, 'file');
  ordinaryPath(file, 'file');
  const config = parseProjectManifest(readFileSync(file, 'utf8'), selectionFields);
  const run = config.toolchainRoot;
  if (config.version !== 1 || typeof run !== 'string' || !isAbsolute(run) || !samePath(resolve(run), run) ||
      readFileSync(ready, 'utf8') !== readyValue(join(directory, fileName), run)) {
    throw new Error('Invalid or mismatched ready selection: ' + file);
  }
  return { file, selected: toolchain(run) };
}

function discover(sandbox, existing) {
  const ready = [];
  const partial = [];
  if (existing) {
    for (const name of readdirSync(sandbox).filter(name => name.startsWith(prefix)).sort()) {
      const directory = join(sandbox, name);
      // A collision or redirected entry must never be traversed or silently ignored.
      privateDirectory(directory);
      if (stat(join(directory, markerName))) ready.push(join(directory, fileName));
      else partial.push(directory);
    }
  }
  return { ready, partial };
}

function cliSetup(root) { return 'node ' + quote(join(root, 'setup.mjs')); }

function choice(root, file) { return cliSetup(root) + ' --selection-file ' + quote(file); }

function receiptRoot(input) {
  const path = resolve(input);
  return basename(path) === 'result.json' ? dirname(path) : path;
}

function installOptional(root, language, npmCli, launcher, rustInstaller, install, spawn) {
  const [, example, guide] = languages.get(language);
  if(['javascript','typescript'].includes(language)){
    const sandbox=join(root,'.sandbox');
    if(!stat(sandbox))mkdirSync(sandbox,{mode:0o700});
    privateDirectory(sandbox);
    const installer=join(root,'install-javascript.mjs');
    const r=spawn(process.execPath,[installer,npmCli,sandbox],{cwd:root,stdio:'inherit',shell:false});
    if(r.error||r.status!==0)throw Error('Jco installation failed: '+(r.error?.message||r.signal||r.status)+'. See '+guide);
    const sample=windows&&process.arch==='arm64'?'research/javascript/hello-wasi.'+(language==='javascript'?'js':'ts'):example;
    console.log(cliSetup(root)+' --with '+language+' '+quote('<retained-run>')+' run '+quote(join(root,sample)));
    return 0;
  }
  const [executable, base] = windows && language !== 'rust' ? ['py', ['-3.12', '-B']] : launcher;
  const installer = join(root, language === 'rust' ? rustInstaller : 'install-' + language + '.py');
  const args = [...base, installer, language === 'rust' ? install : '--install'];
  if (language === 'assemblyscript') {
    args.unshift('-I');
    args.push('--node', process.execPath, '--npm-cli', npmCli);
  }
  const result = spawn(executable, args, { cwd: root, stdio: 'inherit', shell: false });
  if (result.error || result.status !== 0) {
    throw new Error(executable + ' failed running ' + installer + ': ' +
      (result.error?.message ?? result.signal ?? ('exit ' + result.status)) + '. See ' + guide + ' for prerequisites and retained runs.');
  }
  console.log('Pass the printed Retained run path after the installer reports PASS.');
  const setupCommand = language === 'assemblyscript'
    ? (windows ? '& ' : '') + quote(process.execPath) + ' ' + quote(join(root, 'setup.mjs'))
    : cliSetup(root);
  console.log(setupCommand + ' --with ' + language + ' ' + quote('<retained-run>') + ' run ' + quote(join(root, example)));
  return 0;
}

function showSelection(root, file, run) {
  console.log('Ready selection: ' + file);
  console.log('Selected receipt: ' + join(run, 'result.json'));
  console.log(choice(root, file) + ' doctor');
  console.log(choice(root, file) + ' run ' + quote(join(root, 'hello.c')));
}

function installerRuns(sandbox, runPrefix) {
  if (!stat(sandbox)) return [];
  privateDirectory(sandbox);
  return readdirSync(sandbox).filter(name => name.startsWith(runPrefix)).map(name => join(sandbox, name));
}

function installNew(root, sandbox, [executable, args], installer, install, runPrefix, spawn) {
  const before = new Set(installerRuns(sandbox, runPrefix));
  const result = spawn(executable, [...args, installer, install], { cwd: root, stdio: 'inherit', shell: false });
  const fresh = installerRuns(sandbox, runPrefix).filter(run => !before.has(run));
  const retained = fresh.length ? '\nRetained new paths:\n  ' + fresh.join('\n  ') : '\nInstaller destination: ' + sandbox;
  if (result.error || result.status !== 0) {
    throw new Error(executable + ' failed running ' + installer + ': ' + (result.error?.message ?? result.signal ?? ('exit ' + result.status)) + retained);
  }
  if (fresh.length !== 1) throw new Error('Expected exactly one new C/C++ installer run, found ' + fresh.length + '.' + retained);
  return fresh[0];
}

function publish(root, sandbox, run, spawn) {
  console.log('C/C++ installer run: ' + run);
  const selected = atStage('C/C++ receipt validation', () => toolchain(run));
  const smoke = (args, expectedOutput) => {
    const status = runBasicCli(args, selected, { spawn, expectedOutput });
    if (status !== 0) throw new Error(args.join(' ') + ' exited with ' + status + '. Retained run and workspace: ' + run);
  };
  atStage('Selected CLI smoke', () => {
    smoke(['doctor']);
    for (const [file, output] of examples) smoke(['run', join(root, file)], output);
  });
  const directory = join(sandbox, prefix + randomUUID());
  const file = join(directory, fileName);
  atStage('Create selection at ' + directory, () => {
    if (!stat(sandbox)) mkdirSync(sandbox, { mode: 0o700 });
    privateDirectory(sandbox);
    mkdirSync(directory, { mode: 0o700 });
    privateDirectory(directory);
    writeFileSync(file, JSON.stringify({ version: 1, toolchainRoot: selected.root }, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    writeFileSync(join(directory, markerName), readyValue(file, selected.root), { flag: 'wx', mode: 0o600 });
  });
  showSelection(root, file, run);
  return 0;
}

export function easySetup(args, root, { installerName, rustInstaller, runPrefix, plan, install }, spawn = spawnSync) {
  const explicit = args[0] === '--selection-file' ? args[1] : undefined;
  let command = args[0] === '--selection-file' ? args.slice(2) : args;
  let optional;
  if (command[0] === '--with') {
    const [, language, receipt, action] = command;
    if (!languages.has(language) || !receipt?.trim() || receipt.startsWith('--') || !actions.includes(action)) {
      throw new Error('Usage: node setup.mjs [--selection-file <selection.json>] ' + withUsage + ' doctor/build/run/build-project/run-project');
    }
    optional = { language, receipt };
    command = command.slice(3);
  }
  const [action, input, npmFlag, npmCli] = command;
  const installLanguage = action === '--install-language' && args[0] === action;
  if (installLanguage && (!languages.has(input) || (['assemblyscript','javascript','typescript'].includes(input)
    ? args.length !== 4 || npmFlag !== '--npm-cli' || !isAbsolute(npmCli)
    : args.length !== 2))) {
    throw new Error('Usage: node setup.mjs ' + installLanguageUsage);
  }
  if ((optional?.language === 'tinygo' || (installLanguage && input === 'tinygo')) && windows && process.arch === 'arm64') {
    throw new Error('Native TinyGo is unavailable on Windows ARM64');
  }
  if ((optional?.language === 'fortran' || (installLanguage && input === 'fortran')) && !fortranInstallerHost()) {
    throw new Error('No native Fortran installer for this host');
  }
  const luaOptional=optional?.language==='lua';
  if((luaOptional||(installLanguage&&input==='lua'))&&!jcoInstallerHost())throw Error('No native Lua installer candidate for this host');
  if(luaOptional&&['build-project','run-project'].includes(action))throw Error('Lua supports single-file commands only');
  if(luaOptional&&['build','run'].includes(action)&&!String(input||'').toLowerCase().endsWith('.lua'))throw Error('Expected a Lua source file');
  const jcoOptional=['javascript','typescript'].includes(optional?.language);
  if ((jcoOptional || (installLanguage&&['javascript','typescript'].includes(input)))&&!jcoInstallerHost())throw Error('No native Jco installer candidate for this host');
  if(jcoOptional&&['build-project','run-project'].includes(action))throw Error('Jco experimental requires a source module and explicit WIT world');
  if(jcoOptional&&['build','run'].includes(action)&&!String(input||'').toLowerCase().endsWith(optional.language==='javascript'?'.js':'.ts'))throw Error('Jco source extension does not match selected language');
  if (optional?.language === 'fortran' && ['build-project','run-project'].includes(action)) throw new Error('Fortran supports single-file commands only');
  const installRequested = action === '--install-c-cpp';
  const selectRequested = action === '--select-c-cpp';
  const checkRequested = action === '--check';
  if ((args[0] === '--selection-file' && (!explicit || explicit.startsWith('--') || !(installRequested || actions.includes(action)))) ||
      ((installRequested || checkRequested || action === 'doctor') && command.length !== 1) ||
      ((selectRequested || (actions.includes(action) && action !== 'doctor')) &&
        (!input?.trim() || (command.length !== 2 && !((optional?.language === 'go' && ['run','run-project'].includes(action) || jcoOptional&&action==='run'&&command[2]==='--' || luaOptional&&action==='run'&&['--','--dir'].includes(command[2])) && command.length > 2)))) ||
      (selectRequested && input.startsWith('--')) ||
      !(installRequested || selectRequested || checkRequested || installLanguage || actions.includes(action))) {
    throw new Error('Usage: node setup.mjs --check | --select-c-cpp <successful-run-or-result.json>\n' +
      '       node setup.mjs [--selection-file <selection.json>] --install-c-cpp\n' +
      '       node setup.mjs [--selection-file <selection.json>] [' + withUsage + '] doctor/build/run/build-project/run-project\n' +
      '       node setup.mjs ' + installLanguageUsage);
  }
  const sandbox = join(root, '.sandbox');
  const installer = join(root, installerName);
  const launcher = atStage('Easy Setup host preflight', () => checkSession(root, spawn));
  const existing = atStage('Checkout preflight', () => {
    ordinaryAncestors(root);
    const existing = stat(sandbox);
    if (existing) privateDirectory(sandbox);
    return existing;
  });
  if (installLanguage) return atStage('Install ' + input, () => installOptional(root, input, npmCli, launcher, rustInstaller, install, spawn));
  const preflight = () => atStage('C/C++ install preflight', () => {
    checkInstaller(root, existing ? sandbox : root, launcher, installer, plan, spawn);
    console.log('Selection destination: ' + join(sandbox, prefix + '<unique>', fileName));
  });

  if (checkRequested) {
    preflight();
    console.log('CHECK PASS (read-only)');
    return 0;
  }
  const recover = '\nUse ' + cliSetup(root) + ' --select-c-cpp <successful-run-or-result.json> to recover from an explicitly chosen PASS receipt.';
  if (selectRequested) {
    const run = receiptRoot(input);
    return atStage('Select C/C++ (retained paths ' + run + ' and ' + sandbox + ')', () => {
      try { return publish(root, sandbox, run, spawn); }
      catch (error) { throw new Error(error.message + recover, { cause: error }); }
    });
  }
  const file = atStage('Find Easy Setup selection in ' + sandbox, () => {
    if (explicit !== undefined) return explicit;
    let selections;
    try { selections = discover(sandbox, existing); }
    catch (error) { throw new Error(error.message + recover, { cause: error }); }
    const { ready, partial } = selections;
    if (partial.length) console.log('Incomplete selections retained:\n  ' + partial.join('\n  '));
    if (ready.length > 1) {
      const withOption = optional ? ' --with ' + optional.language + ' ' + quote(optional.receipt) : '';
      const suffix = withOption + ' ' + action + (input === undefined ? '' : ' ' + quote(input));
      throw new Error('Multiple ready selections. Choose an explicit selection:\n  ' + ready.map(path => choice(root, path) + suffix).join('\n  ') + recover);
    }
    if (!ready.length && !installRequested) throw new Error('Run ' + cliSetup(root) + ' --install-c-cpp for C/C++ first.' + recover);
    return ready[0];
  });
  if (file !== undefined) {
    const { file: path, selected } = atStage('Validate C/C++ selection ' + resolve(file), () => {
      try { return readSelection(sandbox, file); }
      catch (error) { throw new Error(error.message + recover, { cause: error }); }
    });
    if (optional) {
      const [option] = languages.get(optional.language);
      let tool = receiptRoot(optional.receipt);
      if (jcoOptional) {
        const tools=atStage('Validate Jco receipt',()=>{ordinaryAncestors(tool);return jcoToolsFromReceipt(tool);});
        return runCli(['--toolchain-root', selected.root, option, tools.entry, '--js-wit',tools.wit,'--js-backend',tools.backend,...command]);
      }
      if (optional.language === 'fortran') {
        const tools = atStage('Validate Fortran receipt', () => {
          ordinaryAncestors(tool);
          return fortranToolsFromReceipt(tool);
        });
        return runCli(['--toolchain-root', selected.root, option, tools.compiler, '--fortran-wasm-as', tools.assembler, ...command]);
      }
      if (luaOptional) ordinaryAncestors(tool);
      if (optional.language === 'go') {
        tool = atStage('Validate standard Go receipt', () => {
          ordinaryAncestors(tool);
          return standardGoSdkFromReceipt(tool);
        });
      }
      return runCli(['--toolchain-root', selected.root, option, tool, ...command]);
    }
    if (!installRequested && action !== 'doctor') return runBasicCli(command, selected, { spawn });
    console.log('Selected receipt: ' + join(selected.root, 'result.json'));
    const status = runBasicCli(['doctor'], selected, { spawn });
    if (status !== 0) {
      console.error('Selected CLI doctor failed at ' + path + '. Retained run: ' + selected.root + recover);
      return status;
    }
    if (!installRequested) return 0;
    console.log('C/C++ is already selected.');
    showSelection(root, path, selected.root);
    return 0;
  }
  return atStage('Install C/C++ (retained destination ' + sandbox + ')', () => {
    try {
      preflight();
      const run = atStage('Host installer', () => installNew(root, sandbox, launcher, installer, install, runPrefix, spawn));
      return publish(root, sandbox, run, spawn);
    } catch (error) {
      throw new Error(error.message + '\nRetry with ' + cliSetup(root) + ' --install-c-cpp.' + recover, { cause: error });
    }
  });
}
