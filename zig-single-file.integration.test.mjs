import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sandboxToolchain } from './sandbox-toolchain.mjs';
import { zigToolchain } from './zig-single-file.mjs';

const root = fileURLToPath(new URL('.', import.meta.url));
const installedC = process.env.WASMUP_TEST_TOOLCHAIN_ROOT;
const installedZig = process.env.WASMUP_TEST_ZIG_ROOT;
const skip = installedC && installedZig ? false : 'set WASMUP_TEST_TOOLCHAIN_ROOT and WASMUP_TEST_ZIG_ROOT explicitly';

test('selected Zig builds and runs single files in fresh workspaces with a poisoned environment', { skip }, () => {
  const zig = zigToolchain(installedZig);
  const selected = sandboxToolchain(installedC);
  const workspace = realpathSync.native(join(selected.root, 'workspace'));
  const zigBuilds = () => readdirSync(workspace).filter(name => name.startsWith('zig-')).sort();
  const installerFiles = ['result.json', 'hello.wasm'].map(name => join(zig.root, name));
  const installerSnapshot = installerFiles.map(file => readFileSync(file));

  const base = join(root, '.sandbox', 'workspace');
  mkdirSync(base, { recursive: true });
  const cwd = mkdtempSync(join(base, "zig integration ' [&$]-"));
  const source = join(cwd, "source ' [&$]");
  const poison = join(cwd, 'poison');
  mkdirSync(source);
  mkdirSync(poison);
  copyFileSync(join(root, 'hello.zig'), join(source, 'hello.zig'));
  writeFileSync(join(source, 'hello.wasm'), 'pre-existing source-side output');
  writeFileSync(join(source, 'bad.zig'), 'pub fn main() void {\n');
  writeFileSync(join(source, 'exit.zig'), 'pub fn main() u8 { return 17; }\n');
  const suffix = process.platform === 'win32' ? '.exe' : '';
  for (const name of ['zig', 'wasmtime']) writeFileSync(join(poison, name + suffix), 'unexpected tool', { mode: 0o755 });
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    !/^(?:path|home|userprofile|appdata|localappdata|temp|tmp|tmpdir|xdg_.+|zig_.+)$/i.test(key)));
  for (const name of ['PATH', 'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP', 'TMPDIR',
    'XDG_CACHE_HOME', 'ZIG_LIB_DIR', 'ZIG_LOCAL_CACHE_DIR', 'ZIG_GLOBAL_CACHE_DIR']) env[name] = poison;
  const snapshot = directory => readdirSync(directory).sort().map(file => [file, readFileSync(join(directory, file))]);
  const sourceSnapshot = snapshot(source);
  const poisonSnapshot = snapshot(poison);

  const cSelection = ['--toolchain-root', selected.root];
  const zigSelection = ['--zig-root', resolve(installedZig)];
  const selectionFile = join(cwd, 'selection.json');
  const config = JSON.stringify({ version: 1, toolchainRoot: selected.root });
  writeFileSync(selectionFile, config);
  const savedSelection = ['--selection-file', selectionFile];
  const input = relative(cwd, join(source, 'hello.zig'));
  const invoke = (...args) => {
    const result = spawnSync(process.execPath, [join(root, 'cli.mjs'), ...args], {
      cwd, env, encoding: 'utf8', shell: false, timeout: 200000,
    });
    assert.ifError(result.error);
    return result;
  };
  const greeting = 'Hello from Zig WASMUP';
  const built = result => {
    const outputs = result.stdout.trim().split(/\r?\n/).filter(line => line.startsWith('Built: '));
    assert.equal(outputs.length, 1, result.stdout + result.stderr);
    const artifact = outputs[0].slice('Built: '.length);
    assert.match(relative(workspace, dirname(artifact)), /^zig-[^\\/]+$/);
    assert.ok(WebAssembly.validate(readFileSync(artifact)));
    return artifact;
  };

  const before = zigBuilds();
  const defaultDoctor = invoke(...savedSelection, 'doctor');
  assert.equal(defaultDoctor.status, 0, defaultDoctor.stderr + defaultDoctor.stdout);
  assert.doesNotMatch(defaultDoctor.stdout, /^zig:/m);
  const doctor = invoke(...cSelection, ...zigSelection, 'doctor');
  assert.equal(doctor.status, 0, doctor.stderr + doctor.stdout);
  assert.ok(doctor.stdout.split(/\r?\n/).includes(`zig: available (${zig.compiler})`));
  for (const [args, message] of [
    [[...cSelection, 'build', input], /requires --zig-root/],
    [[...savedSelection, 'run', input], /requires --zig-root/],
    [[...cSelection, '--zig-root', join(cwd, 'missing'), 'build', input], /Invalid --zig-root/],
    [[...cSelection, '--zig-root', source, 'run', input], /Invalid --zig-root/],
    [[...zigSelection, 'run', input], /requires one C\/C\+\+/],
    [[...cSelection, ...zigSelection, ...zigSelection, 'build', input], /requires one directory/],
  ]) {
    const result = invoke(...args);
    assert.equal(result.status, 2, result.stderr + result.stdout);
    assert.match(result.stderr, message);
    assert.doesNotMatch(result.stdout, /^Built: /m);
  }
  assert.deepEqual(zigBuilds(), before);

  const compile = invoke(...cSelection, ...zigSelection, 'build', input);
  assert.equal(compile.status, 0, compile.stderr + compile.stdout);
  assert.ok(!compile.stdout.includes(greeting));
  const first = built(compile);
  const firstBytes = readFileSync(first);
  const run = invoke(...savedSelection, 'run', input, ...zigSelection);
  assert.equal(run.status, 0, run.stderr + run.stdout);
  assert.ok(run.stdout.split(/\r?\n/).includes(greeting), run.stdout);
  const second = built(run);
  assert.notEqual(second, first);
  const secondBytes = readFileSync(second);

  const failed = invoke(...cSelection, ...zigSelection, 'run', relative(cwd, join(source, 'bad.zig')));
  assert.ok(failed.status > 0, failed.stderr + failed.stdout);
  assert.doesNotMatch(failed.stdout, /^Built: /m);
  assert.ok(!failed.stdout.includes(greeting));
  const guestExit = invoke(...cSelection, ...zigSelection, 'run', relative(cwd, join(source, 'exit.zig')));
  assert.equal(guestExit.status, 17, guestExit.stderr + guestExit.stdout);
  built(guestExit);

  assert.deepEqual(readFileSync(first), firstBytes);
  assert.deepEqual(readFileSync(second), secondBytes);
  assert.deepEqual(snapshot(source), sourceSnapshot);
  assert.deepEqual(snapshot(poison), poisonSnapshot);
  assert.deepEqual(installerFiles.map(file => readFileSync(file)), installerSnapshot);
  assert.equal(readFileSync(selectionFile, 'utf8'), config);
});
