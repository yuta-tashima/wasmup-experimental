import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { runBasicCli } from './cli.mjs';
import { checkInstaller, checkSession, ordinaryAncestors, ordinaryPath, privateDirectory, samePath } from './easy-setup-host.mjs';
import { parseProjectManifest } from './project-build.mjs';
import { sandboxToolchain } from './sandbox-toolchain.mjs';

const windows = process.platform === 'win32';
const prefix = 'easy-c-cpp-';
const fileName = 'selection.json';
const markerName = 'ready';
const selectionFields = new Set(['version', 'toolchainRoot']);
const actions = ['doctor', 'build', 'run', 'build-project', 'run-project'];
const examples = [['hello.c', 'Hello from WASMUP'], ['hello_cpp.cpp', 'Hello from C++ WASMUP']];
const quote = value => "'" + value.replaceAll("'", windows ? "''" : "'\"'\"'") + "'";
const stat = path => lstatSync(path, { throwIfNoEntry: false });

export function isEasySetup(args) {
  return ['--check', '--install-c-cpp', '--select-c-cpp', '--selection-file', ...actions].includes(args[0]);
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

export function easySetup(args, root, { installerName, runPrefix, plan, install }, spawn = spawnSync) {
  const explicit = args[0] === '--selection-file' ? args[1] : undefined;
  const command = args[0] === '--selection-file' ? args.slice(2) : args;
  const [action, input] = command;
  const installRequested = action === '--install-c-cpp';
  const selectRequested = action === '--select-c-cpp';
  const checkRequested = action === '--check';
  if ((args[0] === '--selection-file' && (!explicit || explicit.startsWith('--') || !(installRequested || actions.includes(action)))) ||
      ((installRequested || checkRequested || action === 'doctor') && command.length !== 1) ||
      ((selectRequested || (actions.includes(action) && action !== 'doctor')) && (command.length !== 2 || !input?.trim())) ||
      (selectRequested && input.startsWith('--')) ||
      !(installRequested || selectRequested || checkRequested || actions.includes(action))) {
    throw new Error('Usage: node setup.mjs --check | --select-c-cpp <successful-run-or-result.json> | [--selection-file <selection.json>] --install-c-cpp | [--selection-file <selection.json>] doctor/build/run/build-project/run-project');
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
    const path = resolve(input);
    const run = basename(path) === 'result.json' ? dirname(path) : path;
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
      const suffix = ' ' + action + (input === undefined ? '' : ' ' + quote(input));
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
