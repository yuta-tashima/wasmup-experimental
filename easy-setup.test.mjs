import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { easySetup, isEasySetup } from './easy-setup.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const windows = process.platform === 'win32';
const mac = process.platform === 'darwin';
const platform = windows && process.arch === 'x64' ? undefined : (windows ? 'windows' : mac ? 'macos' : 'linux') + '-' + process.arch;
const pinFile = 'official-pins' + (platform ? '-' + platform : '') + '.json';
const pins = JSON.parse(readFileSync(join(root, 'scripts', pinFile), 'utf8'));
const runPrefix = windows ? 'c-hello-' : mac ? 'macos-c-hello-' : 'linux-c-hello-';
const host = { installerName: windows ? 'install.ps1' : mac ? 'install-macos.py' : 'install-linux.py', runPrefix,
  plan: windows ? '-Plan' : '--plan', install: windows ? '-Install' : '--install',
  rustInstaller: windows ? 'install-rust.ps1' : 'install-rust-posix.py' };
const posixRoot = !windows && process.getuid() === 0;
const suffix = windows ? '.exe' : '';
const exe = name => name + suffix;

function fixture(t) {
  const base = join(root, '.sandbox', 'workspace');
  mkdirSync(base, { recursive: true, mode: 0o700 });
  const checkout = mkdtempSync(join(base, "easy setup ' \u65e5\u672c\u8a9e "));
  for (const source of ['hello.c', 'hello_cpp.cpp']) copyFileSync(join(root, source), join(checkout, source));
  t.diagnostic('Retained fixture: ' + checkout);
  return checkout;
}

function receipt(sandbox, name, edit = () => {}) {
  mkdirSync(sandbox, { recursive: true, mode: 0o700 });
  const run = join(sandbox, runPrefix + name);
  const [sdk, runtime] = pins.assets.map(asset => join(run, 'tools', asset.name, asset.archive.replace(/\.(?:tar\.(?:gz|xz)|zip)$/, '')));
  mkdirSync(join(sdk, 'bin'), { recursive: true });
  mkdirSync(join(sdk, 'share', 'wasi-sysroot'), { recursive: true });
  mkdirSync(runtime, { recursive: true });
  mkdirSync(join(run, 'workspace'));
  for (const name of ['clang', 'clang++', 'wasm-ld']) writeFileSync(join(sdk, 'bin', exe(name)), '', { flag: 'wx' });
  writeFileSync(join(runtime, exe('wasmtime')), '', { flag: 'wx' });
  const report = { platform, status: 'PASS', run, output: ['Hello from WASMUP'], cppOutput: ['Hello from C++ WASMUP'],
    assets: pins.assets.map(({ archive, sha256 }) => ({ archive, sha256, entries: 1 })) };
  edit(report);
  writeFileSync(join(run, 'result.json'), JSON.stringify(report), { flag: 'wx' });
  return run;
}

function mockHost(checkout, override = () => {}) {
  const calls = [];
  const spawned = (file, args, options) => {
    calls.push([file, args, options]);
    const custom = override(file, args, options);
    if (custom) return custom;
    if (args.includes(host.install)) assert.fail('Unexpected install attempt');
    if (basename(file) === 'powershell.exe' && args.includes('-Command')) {
      return { status: 0, stdout: [process.arch, process.arch, process.arch].join('\n') };
    }
    if (file === '/usr/sbin/sysctl') return { status: 0, stdout: '0' };
    if (file === 'python3' && args.includes('-c')) return { status: 0, stdout: process.arch + ' 64' };
    if (args.includes(host.plan)) return { status: 0, stdout: 'Pinned read-only plan' };
    if (args.includes('--version')) return { status: 0, stdout: 'Version' };
    if ([exe('clang'), exe('clang++')].includes(basename(file))) {
      writeFileSync(args.at(-1), Buffer.from([0, 97, 115, 109, 1, 0, 0, 0]), { flag: 'wx' });
      return { status: 0 };
    }
    if (basename(file) === exe('wasmtime')) {
      return { status: 0, stdout: basename(args.at(-1)) === 'hello_cpp.wasm' ? 'Hello from C++ WASMUP\n' : 'Hello from WASMUP\n' };
    }
    assert.fail('Unexpected process: ' + file + ' ' + args.join(' '));
  };
  return { calls, run: (...args) => easySetup(args, checkout, host, spawned) };
}

function readyFiles(sandbox) {
  if (!existsSync(sandbox)) return [];
  return readdirSync(sandbox).filter(name => name.startsWith('easy-c-cpp-') && existsSync(join(sandbox, name, 'ready')))
    .map(name => join(sandbox, name, 'selection.json'));
}

test('Easy Setup preflight is read-only and checks the actual plan and local dependencies', { skip: posixRoot }, t => {
  const checkout = fixture(t);
  const original = readdirSync(checkout);
  const { calls, run } = mockHost(checkout);
  assert.equal(run('--check'), 0);
  assert.deepEqual(readdirSync(checkout), original);
  assert.equal(calls.filter(([, args]) => args.includes(host.plan)).length, 1);
  assert.ok(calls.every(([, args]) => !args.includes(host.install)));
  const broken = mockHost(checkout, (file, args) => {
    if (windows ? args.includes('-Command') : args.includes('-c')) return { status: 1, stderr: 'prerequisite sentinel' };
  });
  assert.throws(() => broken.run('--install-c-cpp'), /preflight:.*prerequisite sentinel/);
  assert.deepEqual(readdirSync(checkout), original);
  assert.throws(() => run('--check', '--install-c-cpp'), /Usage/);
  const blockedPlan = mockHost(checkout, (file, args) => {
    if (args.includes(host.plan)) return { status: 1, stderr: 'plan/policy sentinel' };
  });
  assert.throws(() => blockedPlan.run('--check'), /C\/C\+\+ install preflight:.*plan\/policy sentinel/);
  assert.deepEqual(readdirSync(checkout), original);
});

test('Easy Setup rejects redirected paths without using the target', { skip: posixRoot }, t => {
  const checkout = fixture(t);
  const target = join(checkout, 'directory');
  mkdirSync(target, { mode: 0o700 });
  symlinkSync(target, join(checkout, '.sandbox'), windows ? 'junction' : 'dir');
  const api = mockHost(checkout);
  assert.throws(() => api.run('--check'), /Checkout preflight:.*without redirection/);
  assert.throws(() => api.run('doctor'), /Checkout preflight:.*without redirection/);
  assert.equal(api.calls.some(([, args]) => args.includes(host.plan) || args.includes(host.install)), false);
  assert.deepEqual(readdirSync(target), []);
});

test('legacy, incomplete, malformed, moved and ambiguous selections fail closed', { skip: posixRoot }, t => {
  const checkout = fixture(t);
  const sandbox = join(checkout, '.sandbox');
  const run = receipt(sandbox, 'historic');
  const api = mockHost(checkout);
  assert.throws(() => api.run('doctor'), /--install-c-cpp[\s\S]*--select-c-cpp/);
  assert.deepEqual(readdirSync(join(run, 'workspace')), []);
  const incomplete = join(sandbox, 'easy-c-cpp-incomplete');
  mkdirSync(incomplete, { mode: 0o700 });
  const incompleteFile = join(incomplete, 'selection.json');
  writeFileSync(incompleteFile, JSON.stringify({ version: 1, toolchainRoot: run }), { flag: 'wx' });
  assert.throws(() => api.run('--selection-file', incompleteFile, 'doctor'), /ready/);
  assert.throws(() => api.run('doctor'), /--install-c-cpp/);
  const wrong = receipt(sandbox, 'missing-cpp', result => { delete result.cppOutput; });
  assert.throws(() => api.run('--select-c-cpp', wrong), /receipt validation/);
  assert.deepEqual(readyFiles(sandbox), []);

  assert.equal(api.run('--select-c-cpp', join(run, 'result.json')), 0);
  const [first] = readyFiles(sandbox);
  assert.equal(api.run('doctor'), 0);
  const moved = join(sandbox, 'easy-c-cpp-moved');
  mkdirSync(moved, { mode: 0o700 });
  copyFileSync(first, join(moved, 'selection.json'));
  copyFileSync(join(dirname(first), 'ready'), join(moved, 'ready'));
  assert.throws(() => api.run('--selection-file', join(moved, 'selection.json'), 'doctor'), /mismatched ready selection/);
  assert.throws(() => api.run('run', join(checkout, 'hello.c')), /Multiple ready selections[\s\S]*--selection-file/);
  assert.throws(() => api.run('--install-c-cpp'), /Multiple ready selections/);
  assert.equal(api.run('--selection-file', first, '--install-c-cpp'), 0);

  const malformed = join(sandbox, 'easy-c-cpp-malformed');
  mkdirSync(malformed, { mode: 0o700 });
  const bad = join(malformed, 'selection.json');
  writeFileSync(bad, '{"version":0,"version":1,"toolchainRoot":' + JSON.stringify(run) + '}', { flag: 'wx' });
  writeFileSync(join(malformed, 'ready'), JSON.stringify([bad, run]) + '\n', { flag: 'wx' });
  assert.throws(() => api.run('--selection-file', bad, 'doctor'), /Duplicate manifest field/);
  const collision = join(sandbox, 'easy-c-cpp-collision');
  writeFileSync(collision, 'preserve', { flag: 'wx' });
  assert.throws(() => api.run('doctor'), /ordinary directory[\s\S]*--select-c-cpp/);
  assert.equal(readFileSync(collision, 'utf8'), 'preserve');
});

test('install selects only one fresh receipt, repeat uses it, and interrupted runs can be recovered explicitly', { skip: posixRoot }, t => {
  const checkout = fixture(t);
  const sandbox = join(checkout, '.sandbox');
  receipt(sandbox, 'pre-existing');
  let installs = 0;
  const api = mockHost(checkout, (file, args) => {
    if (args.includes(host.install)) {
      installs++;
      receipt(sandbox, 'fresh');
      return { status: 0 };
    }
  });
  assert.equal(api.run('--install-c-cpp'), 0);
  const [selected] = readyFiles(sandbox);
  assert.equal(JSON.parse(readFileSync(selected)).toolchainRoot, join(sandbox, runPrefix + 'fresh'));
  assert.equal(api.run('--install-c-cpp'), 0);
  assert.equal(installs, 1);
  assert.deepEqual(readyFiles(sandbox), [selected]);

  const retry = fixture(t);
  const target = join(retry, '.sandbox');
  const interrupted = mockHost(retry, (file, args) => {
    if (args.includes(host.install)) {
      receipt(target, 'first');
      receipt(target, 'concurrent');
      return { status: 0 };
    }
  });
  assert.throws(() => interrupted.run('--install-c-cpp'), /Host installer: Expected exactly one new[\s\S]*concurrent[\s\S]*--select-c-cpp/);
  assert.deepEqual(readyFiles(target), []);
  const chosen = join(target, runPrefix + 'first');
  const badSmoke = mockHost(retry, (file, args, options) => {
    if (basename(file) === exe('wasmtime') && args[0] === 'run') {
      assert.deepEqual(args, ['run', '-C', 'cache=n', args[3]]);
      assert.equal(options.cwd, dirname(args[3]));
      assert.deepEqual(options.stdio, ['ignore', 'pipe', 'inherit']);
      return { status: 0, stdout: 'wrong hello' };
    }
  });
  assert.throws(() => badSmoke.run('--select-c-cpp', chosen), /Selected CLI smoke.*exited with 1/);
  assert.deepEqual(readyFiles(target), []);
  assert.equal(interrupted.run('--select-c-cpp', chosen), 0);
  assert.equal(readyFiles(target).length, 1);
});

test('Easy Setup dispatches through the selected CLI with literal paths and native tool exit codes', { skip: posixRoot }, t => {
  const checkout = fixture(t);
  const sandbox = join(checkout, '.sandbox');
  const run = receipt(sandbox, 'cli');
  assert.equal(mockHost(checkout).run('--select-c-cpp', run), 0);
  const source = join(checkout, 'source with spaces \u65e5.c');
  const manifest = join(checkout, 'wasmup.json');
  writeFileSync(source, 'int main(void) { return 37; }', { flag: 'wx' });
  writeFileSync(manifest, JSON.stringify({ version: 1, name: 'project', language: 'c', sources: [basename(source)] }), { flag: 'wx' });
  const api = mockHost(checkout, (file, args) => {
    if (basename(file) === exe('wasmtime')) return { status: args[0] === '--version' ? 5 : 37 };
  });
  const before = readdirSync(join(run, 'workspace'));
  assert.equal(api.run('doctor'), 3);
  const unavailableCompiler = mockHost(checkout, (file, args) => {
    if (basename(file) === exe('clang++') && args[0] === '--version') return { status: 6 };
  });
  assert.equal(unavailableCompiler.run('doctor'), 3);
  assert.deepEqual(readdirSync(join(run, 'workspace')), before);
  assert.equal(api.run('--install-c-cpp'), 3);
  assert.equal(api.run('build', source), 0);
  assert.equal(api.run('run', source), 37);
  assert.equal(api.run('build-project', manifest), 0);
  assert.equal(api.run('run-project', manifest), 37);
  const compile = api.calls.find(([file, args]) => basename(file) === exe('clang') && args.includes(source));
  assert.ok(compile[1].includes(source));
  assert.equal(compile[2].shell, false);
  const guest = api.calls.find(([file, args]) => basename(file) === exe('wasmtime') && args[0] === 'run');
  assert.deepEqual(guest[1], ['run', '-C', 'cache=n', guest[1][3]]);
  assert.equal(guest[2].cwd, dirname(guest[1][3]));
  assert.equal(guest[2].stdio, 'inherit');
  assert.equal(guest[2].shell, false);
  assert.ok(Object.keys(guest[2].env).every(key => ['SYSTEMROOT', 'WINDIR'].includes(key.toUpperCase())));
  assert.equal(api.run('run', guest[1][3]), 37);
  for (const failure of [{ error: new Error('launch sentinel'), status: null }, { signal: 'SIGTERM', status: null }]) {
    const runner = mockHost(checkout, (file, args) => {
      if (basename(file) === exe('wasmtime') && args[0] === 'run') return failure;
    });
    const errors = [];
    const log = t.mock.method(console, 'error', message => errors.push(message));
    try {
      assert.equal(runner.run('run', guest[1][3]), 1);
      assert.deepEqual(errors, ['Wasm run failed: ' + (failure.error?.message ?? failure.signal)]);
    } finally {
      log.mock.restore();
    }
  }
  assert.throws(() => api.run('run', source, '--rust-root'), /Usage/);
  assert.equal(api.run('run-project', join(checkout, 'Cargo.toml')), 2);
  const failed = mockHost(checkout, (file, args) => {
    if (basename(file) === exe('clang') && args.includes(source)) return { status: 9 };
  });
  assert.equal(failed.run('run', source), 9);
  assert.ok(!failed.calls.some(([file, args]) => basename(file) === exe('wasmtime') && args[0] === 'run'));
});

test('Easy Setup uses one explicit optional receipt through the existing CLI selectors', { skip: posixRoot }, t => {
  const checkout = fixture(t);
  const sandbox = join(checkout, '.sandbox');
  const core = receipt(sandbox, 'optional');
  const input = join(checkout, 'missing source.go');
  const optionalRun = join(sandbox, 'explicit optional run');
  const resultFile = join(optionalRun, 'result.json');
  const api = mockHost(checkout);
  assert.equal(isEasySetup(['--with', 'rust', resultFile, 'doctor']), true);
  assert.throws(() => api.run('--with', 'unknown', optionalRun, 'doctor'), /Usage/);
  assert.throws(() => api.run('--with', 'rust', optionalRun, '--install-c-cpp'), /Usage/);
  assert.throws(() => api.run('--with', 'rust', resultFile, 'doctor'), /--select-c-cpp/);
  assert.deepEqual(readdirSync(join(core, 'workspace')), []);
  assert.equal(api.run('--select-c-cpp', core), 0);

  const [selection] = readyFiles(sandbox);
  const before = readFileSync(selection);
  const errors = [];
  t.mock.method(console, 'error', message => errors.push(message));
  const selectors = { rust: 'rust', tinygo: 'tinygo', zig: 'zig', assemblyscript: 'as' };
  const tinyGoSupported = !windows || process.arch !== 'arm64';
  for (const [language, option] of Object.entries(selectors)) {
    if (language === 'tinygo' && !tinyGoSupported) {
      assert.throws(() => api.run('--with', language, resultFile, 'doctor'), /unavailable on Windows ARM64/);
      continue;
    }
    for (const path of [optionalRun, resultFile]) {
      assert.equal(api.run('--selection-file', selection, '--with', language, path, 'doctor'), 2);
      assert.ok(errors.at(-1).startsWith('Invalid --' + option + '-root: '), errors.at(-1));
    }
  }

  if (tinyGoSupported) {
    const pins = JSON.parse(readFileSync(join(root, 'scripts', 'official-pins-tinygo.json')));
    const host = process.platform + '/' + process.arch;
    for (const tool of ['go/go/bin/go', 'tinygo/tinygo/bin/tinygo', 'binaryen/binaryen-version_133/bin/wasm-opt']) {
      const file = join(optionalRun, 'tools', exe(tool));
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, '');
    }
    const report = { status: 'PASS', host, run: optionalRun, versions: { tinygo: pins.tinygo, go: pins.go, binaryen: pins.binaryen },
      smoke: 'compiled WASM; runtime not tested by installer', assets: pins.hosts[host].map(asset => ({ ...asset, entries: 1 })) };
    writeFileSync(resultFile, JSON.stringify(report), { flag: 'wx' });
    assert.equal(api.run('--with', 'tinygo', resultFile, 'run', input), 2);
    assert.equal(errors.at(-1), 'Input not found: ' + input);
  }
  assert.deepEqual(readyFiles(sandbox), [selection]);
  assert.deepEqual(readFileSync(selection), before);
  assert.equal(api.run('doctor'), 0);
  assert.equal(api.run('--select-c-cpp', core), 0);
  assert.throws(() => api.run('--with', 'rust', resultFile, 'doctor'), /Multiple ready selections[\s\S]*--with rust .*result\.json.* doctor/);
});

test('Explicit optional installs call only the chosen standalone installer', { skip: posixRoot }, t => {
  const checkout = fixture(t);
  const npmCli = join(checkout, 'tools with spaces', 'npm-cli.js');
  const before = readdirSync(checkout);
  const installers = [];
  const output = [];
  t.mock.method(console, 'log', message => output.push(message));
  let result = { status: 0 };
  const api = mockHost(checkout, (file, args, options) => {
    if (args.includes('-Install') || args.includes('--install')) {
      installers.push([file, args, options]);
      return result;
    }
  });
  assert.equal(isEasySetup(['--install-language', 'rust']), true);
  assert.throws(() => api.run('--install-language', 'assemblyscript'), /requires --npm-cli/);
  assert.throws(() => api.run('--install-language', 'assemblyscript', '--npm-cli', 'npm-cli.js'), /requires --npm-cli/);
  assert.throws(() => api.run('--install-language', 'rust', '--npm-cli', npmCli), /Usage/);
  assert.throws(() => api.run('--selection-file', npmCli, '--install-language', 'rust'), /Usage/);
  assert.deepEqual(api.calls, []);
  assert.equal(api.run('--install-language', 'rust'), 0);
  if (windows && process.arch === 'arm64') {
    assert.throws(() => api.run('--install-language', 'tinygo'), /unavailable on Windows ARM64/);
  } else {
    assert.equal(api.run('--install-language', 'tinygo'), 0);
  }
  assert.equal(api.run('--install-language', 'zig'), 0);
  assert.equal(api.run('--install-language', 'assemblyscript', '--npm-cli', npmCli), 0);
  assert.ok(output.at(-1).includes(process.execPath.replaceAll("'", windows ? "''" : "'\"'\"'")));
  assert.ok(output.at(-1).includes("--with assemblyscript '<retained-run>' run"));
  assert.equal(api.run('--install-language', 'go'), 0);
  assert.ok(output.at(-1).includes("--with go '<retained-run>' run"));
  const fortranHost=windows?process.arch==='x64':['linux','darwin'].includes(process.platform)&&['x64','arm64'].includes(process.arch);
  if(fortranHost){
    assert.equal(api.run('--install-language','fortran'),0);
    assert.ok(output.at(-1).includes("--with fortran '<retained-run>' run"));
  }else{
    assert.throws(()=>api.run('--install-language','fortran'),/No native Fortran installer/);
  }
  const python = windows ? 'py' : 'python3';
  const pyArgs = windows ? ['-3.12', '-B'] : ['-B'];
  const expected = [
    [windows ? 'powershell.exe' : 'python3', [
      ...(windows ? ['-NoProfile', '-NonInteractive', '-File'] : ['-B']),
      join(checkout, host.rustInstaller), host.install,
    ]],
    ...(windows && process.arch === 'arm64' ? [] : [[python, [...pyArgs, join(checkout, 'install-tinygo.py'), '--install']]]),
    [python, [...pyArgs, join(checkout, 'install-zig.py'), '--install']],
    [python, ['-I', ...pyArgs, join(checkout, 'install-assemblyscript.py'), '--install', '--node', process.execPath, '--npm-cli', npmCli]],
    [python, [...pyArgs, join(checkout, 'install-go.py'), '--install']],
    ...(fortranHost?[[python,[...pyArgs,join(checkout,'install-fortran.py'),'--install']]]:[]),
  ];
  assert.deepEqual(installers.map(([file, args, options]) => {
    assert.deepEqual(options, { cwd: checkout, stdio: 'inherit', shell: false });
    return [basename(file), args];
  }), expected);
  result = { status: null, error: new Error('EPERM sentinel') };
  assert.throws(() => api.run('--install-language', 'zig'), /Install zig:.*EPERM sentinel.*ZIG-SETUP\.md/);
  assert.deepEqual(readdirSync(checkout), before);
});

const pinned = process.env.WASMUP_EASY_SETUP_TEST_RECEIPT;
test('native pinned receipt survives selection and use from two fresh shells', { skip: !pinned || posixRoot }, t => {
  // Supplying a receipt explicitly opts in to new builds in its workspace.
  const path = resolve(pinned);
  const receiptFile = basename(path) === 'result.json' ? path : join(path, 'result.json');
  const installed = dirname(receiptFile);
  const files = [receiptFile, join(installed, 'workspace', 'hello.wasm'), join(installed, 'workspace', 'hello_cpp.wasm')];
  const digest = file => createHash('sha256').update(readFileSync(file)).digest('hex');
  const before = files.map(digest);
  const checkout = fixture(t);
  for (const name of readdirSync(root).filter(name => name.endsWith('.mjs') && !name.endsWith('.test.mjs'))) {
    copyFileSync(join(root, name), join(checkout, name));
  }
  mkdirSync(join(checkout, 'scripts'));
  for (const name of [pinFile, 'install-python-toolchain.mjs', 'python-toolchain-pins.json', 'official-pins-go.json', 'official-pins-lua.json']) copyFileSync(join(root, 'scripts', name), join(checkout, 'scripts', name));
  const session = () => mkdtempSync(join(checkout, 'new shell '));
  const first = session();
  const second = session();
  const entry = join(checkout, 'setup.mjs');
  const shell = windows ? join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe') : '/bin/sh';
  const quote = value => "'" + value.replaceAll("'", "''") + "'";
  const invoke = (cwd, args, expected = 0) => {
    const nodeArgs = [process.execPath, entry, ...args];
    const shellArgs = windows ? ['-NoProfile', '-NonInteractive', '-Command', '& ' + nodeArgs.map(quote).join(' ') + '; exit $LASTEXITCODE'] :
      ['-c', 'exec "$@"', 'wasmup-test', ...nodeArgs];
    const result = spawnSync(shell, shellArgs, { cwd, env: { ...process.env, PATH: '', Path: '' }, encoding: 'utf8', timeout: 120000 });
    assert.ifError(result.error);
    assert.equal(result.status, expected, result.stdout + result.stderr);
    return result.stdout;
  };
  invoke(first, ['--select-c-cpp', receiptFile]);
  assert.match(invoke(first, ['doctor']), /clang\+\+: available/);
  assert.match(invoke(second, ['doctor']), /wasmtime: available/);
  assert.match(invoke(second, ['run', join(checkout, 'hello.c')]), /Hello from WASMUP/);
  assert.match(invoke(first, ['run', join(checkout, 'hello_cpp.cpp')]), /Hello from C\+\+ WASMUP/);
  assert.match(invoke(second, ['run-project', join(root, 'examples', 'project-c', 'wasmup.json')]), /Built:/);
  const source = join(second, 'exit code.c');
  writeFileSync(source, 'int main(void) { return 37; }', { flag: 'wx' });
  const built = invoke(first, ['build', source]).match(/Built: (.+)/)?.[1].trim();
  assert.ok(built);
  invoke(second, ['run', built], 37);
  writeFileSync(join(second, 'bad.c'), '#error TEST_COMPILE_FAILURE\n', { flag: 'wx' });
  invoke(first, ['build', join(second, 'bad.c')], 1);
  assert.match(invoke(first, ['--install-c-cpp']), /already selected/);
  assert.deepEqual(files.map(digest), before);
  assert.equal(existsSync(join(checkout, 'dist')), false);
});
