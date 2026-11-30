import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sandboxToolchain } from './sandbox-toolchain.mjs';
import { zigToolchain } from './zig-single-file.mjs';

const root = fileURLToPath(new URL('.', import.meta.url));
const installedC = process.env.WASMUP_TEST_TOOLCHAIN_ROOT;
const installedZig = process.env.WASMUP_TEST_ZIG_ROOT;
const skip = installedC && installedZig ? false : 'set WASMUP_TEST_TOOLCHAIN_ROOT and WASMUP_TEST_ZIG_ROOT explicitly';

function snapshot(directory) {
  return readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)).map(entry => {
    const path = join(directory, entry.name);
    return [entry.name, entry.isDirectory() ? snapshot(path) : readFileSync(path)];
  });
}

test('selected Zig builds and runs the WASI project at literal paths without changing the sources', { skip }, () => {
  const zig = zigToolchain(installedZig);
  const selected = sandboxToolchain(installedC);
  const workspace = realpathSync.native(join(selected.root, 'workspace'));
  const buildDirs = () => readdirSync(workspace).filter(name => name.startsWith('project-zig-')).sort();
  const installerFiles = [join(selected.root, 'result.json'), join(zig.root, 'result.json'), join(zig.root, 'hello.wasm')];
  const installerSnapshot = installerFiles.map(file => readFileSync(file));
  const base = join(root, '.sandbox', 'workspace');
  mkdirSync(base, { recursive: true });
  const cwd = mkdtempSync(join(base, "zig build ' [&$]-"));
  const good = join(cwd, "source ' [&$]");
  const bad = join(cwd, 'malformed build');
  const exit = join(cwd, 'guest exit');
  const withZon = join(cwd, 'unsupported package');
  const example = join(root, 'examples', 'project-zig');
  for (const path of [good, bad, exit, withZon]) cpSync(example, path, { recursive: true });
  writeFileSync(join(bad, 'build.zig'), 'pub fn build(\n');
  writeFileSync(join(exit, 'src', 'main.zig'), 'pub fn main() u8 { return 17; }\n');
  writeFileSync(join(withZon, 'build.zig.zon'), '.{}\n');
  for (const path of [good, bad]) {
    const old = join(path, 'zig-out', 'bin', 'wasmup.wasm');
    mkdirSync(dirname(old), { recursive: true });
    writeFileSync(old, Buffer.from('0061736d01000000', 'hex'));
  }

  const poison = join(cwd, "poison ' [&$]");
  mkdirSync(poison);
  const suffix = process.platform === 'win32' ? '.exe' : '';
  for (const name of ['zig', 'wasmtime']) writeFileSync(join(poison, name + suffix), 'unexpected tool', { mode: 0o755 });
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    !/^(?:path|home|userprofile|appdata|localappdata|temp|tmp|tmpdir|xdg_.+|zig_.+)$/i.test(key)));
  for (const name of ['PATH', 'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP', 'TMPDIR',
    'XDG_CACHE_HOME', 'ZIG_LIB_DIR', 'ZIG_LOCAL_CACHE_DIR', 'ZIG_GLOBAL_CACHE_DIR']) env[name] = poison;

  const cSelection = ['--toolchain-root', selected.root];
  const zigSelection = ['--zig-root', zig.root];
  const selectionFile = join(cwd, "selection ' [&$].json");
  writeFileSync(selectionFile, JSON.stringify({ version: 1, toolchainRoot: selected.root }));
  const manifest = path => relative(cwd, join(path, 'build.zig'));
  const original = snapshot(cwd);
  const invoke = (...args) => {
    const result = spawnSync(process.execPath, [join(root, 'cli.mjs'), ...args], {
      cwd, env, encoding: 'utf8', shell: false, timeout: 240000,
    });
    assert.ifError(result.error);
    return result;
  };
  const before = buildDirs();
  for (const action of ['build-project', 'run-project']) {
    for (const [args, message] of [
      [[action, manifest(good)], /requires an existing C\/C\+\+/],
      [[...cSelection, action, manifest(good)], /requires --zig-root/],
      [[...zigSelection, action, manifest(good)], /requires one C\/C\+\+/],
      [[...cSelection, ...zigSelection, action, manifest(good), '-Dtarget=native'], /Usage: wasmup/],
      [[...cSelection, ...zigSelection, action, relative(cwd, good)], /Invalid project manifest/],
      [[...cSelection, ...zigSelection, action, manifest(join(cwd, 'missing'))], /Invalid project manifest/],
      [[...cSelection, ...zigSelection, action, manifest(withZon)], /build\.zig\.zon.*unsupported/],
    ]) {
      const result = invoke(...args);
      assert.equal(result.status, 2, result.stderr + result.stdout);
      assert.match(result.stderr, message);
      assert.doesNotMatch(result.stdout, /^Built: /m);
    }
  }
  assert.deepEqual(buildDirs(), before);

  const greeting = 'Hello from a WASMUP Zig project';
  const built = result => {
    const paths = result.stdout.split(/\r?\n/).filter(line => line.startsWith('Built: '));
    assert.equal(paths.length, 1, result.stderr + result.stdout);
    const file = paths[0].slice('Built: '.length);
    assert.match(relative(workspace, file), /^project-zig-[^\\/]+[\\/]install[\\/]bin[\\/]wasmup\.wasm$/);
    const bytes = readFileSync(file);
    const module = new WebAssembly.Module(bytes);
    assert.ok(WebAssembly.Module.exports(module).some(entry => entry.name === '_start' && entry.kind === 'function'));
    assert.ok(WebAssembly.Module.imports(module).some(entry => entry.module === 'wasi_snapshot_preview1'));
    return { file, bytes };
  };
  const compile = invoke(...cSelection, ...zigSelection, 'build-project', manifest(good));
  assert.equal(compile.status, 0, compile.stderr + compile.stdout);
  assert.doesNotMatch(compile.stdout, new RegExp(greeting));
  const first = built(compile);

  const run = invoke('--selection-file', selectionFile, 'run-project', manifest(good), ...zigSelection);
  assert.equal(run.status, 0, run.stderr + run.stdout);
  assert.ok(run.stdout.split(/\r?\n/).includes(greeting), run.stdout);
  const second = built(run);
  assert.notEqual(first.file, second.file);

  const failure = invoke(...cSelection, ...zigSelection, 'run-project', manifest(bad));
  assert.ok(failure.status > 0, failure.stderr + failure.stdout);
  assert.match(failure.stderr, /build\.zig/);
  assert.doesNotMatch(failure.stdout, /^Built: /m);

  const guestExit = invoke(...cSelection, ...zigSelection, 'run-project', manifest(exit));
  assert.equal(guestExit.status, 17, guestExit.stderr + guestExit.stdout);
  built(guestExit);
  assert.deepEqual(readFileSync(first.file), first.bytes);
  assert.deepEqual(readFileSync(second.file), second.bytes);
  assert.deepEqual(snapshot(cwd), original);
  assert.deepEqual(installerFiles.map(file => readFileSync(file)), installerSnapshot);
});
