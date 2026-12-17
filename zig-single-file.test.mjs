import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, rmdirSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { detect, main } from './cli.mjs';
import { zigPlan } from './zig-plan.mjs';
import { buildZig, checkZigVersion, withZig, zigToolchain } from './zig-single-file.mjs';

const host = `${process.platform}/${process.arch}`;
const skip = !['win32', 'linux', 'darwin'].includes(process.platform) || !['x64', 'arm64'].includes(process.arch);
const wasm = Buffer.from('0061736d01000000', 'hex');

function fixture(t) {
  const workspace = new URL('./.sandbox/workspace/', import.meta.url);
  mkdirSync(workspace, { recursive: true });
  const base = realpathSync.native(workspace);
  const root = mkdtempSync(join(base, "zig fixture ' [&$]-"));
  t.after(() => {
    assert.equal(dirname(realpathSync.native(root)), base);
    rmSync(root, { recursive: true });
  });
  const plan = zigPlan(host);
  const tools = join(root, 'tools', plan.asset.directory);
  const lib = join(tools, 'lib');
  const compiler = join(tools, process.platform === 'win32' ? 'zig.exe' : 'zig');
  const receipt = join(root, 'result.json');
  mkdirSync(lib, { recursive: true });
  writeFileSync(compiler, '', { mode: 0o755 });
  const report = { status: 'PASS', host, version: plan.version, versionOutput: plan.version, target: plan.target,
    run: root, compiler, module: join(root, 'hello.wasm'), entries: 3, asset: plan.asset,
    smoke: 'compiled and validated WASI Preview 1 WebAssembly' };
  writeFileSync(receipt, JSON.stringify(report));
  return { root, receipt, report, compiler, lib };
}

test('Zig receipt is tied to the native host, exact pin, and canonical run', { skip }, t => {
  const { root, receipt, report, compiler } = fixture(t);
  const zig = zigToolchain(root);
  assert.equal(zig.compiler, compiler);
  assert.equal(zig.target, 'wasm32-wasi');
  assert.deepEqual(withZig({ platform: zig.platform }, root).zig, zig);
  assert.throws(() => withZig(undefined, root), /requires one C\/C\+\+/);
  assert.throws(() => withZig({ zig }, root), /requires one C\/C\+\+/);
  assert.throws(() => withZig({ platform: 'wrong' }, root), /must match the host/);
  for (const change of [
    { status: 'FAIL' }, { host: host === 'win32/x64' ? 'linux/x64' : 'win32/x64' },
    { version: '0.17.2' }, { versionOutput: '0.17.1-dev' }, { target: 'wasm32-freestanding' },
    { run: 'relative' }, { run: join(root, 'moved') }, { compiler: join(root, 'zig') },
    { module: 'hello.wasm' }, { smoke: 'unverified' }, { entries: 0 },
    ...Object.keys(report.asset).map(key => ({ asset: { ...report.asset, [key]: 'unverified' } })),
  ]) {
    writeFileSync(receipt, JSON.stringify({ ...report, ...change }));
    assert.throws(() => zigToolchain(root), /successful pinned Zig/, JSON.stringify(change));
  }
  writeFileSync(receipt, '{');
  assert.throws(() => zigToolchain(root), SyntaxError);
});

test('Zig selection requires a regular compiler and library directory', { skip }, t => {
  const { root, compiler, lib } = fixture(t);
  unlinkSync(compiler);
  assert.throws(() => zigToolchain(root), { code: 'ENOENT' });
  mkdirSync(compiler);
  assert.throws(() => zigToolchain(root), /Unexpected file type/);
  rmdirSync(compiler);
  writeFileSync(compiler, '', { mode: 0o755 });
  rmdirSync(lib);
  writeFileSync(lib, 'not a directory');
  assert.throws(() => zigToolchain(root), /Unexpected file type/);
});

test('Zig selection rejects a redirected library and run directory', { skip }, t => {
  const { root, lib } = fixture(t);
  const target = join(root, 'other');
  mkdirSync(target);
  rmdirSync(lib);
  const linkType = process.platform === 'win32' ? 'junction' : 'dir';
  try { symlinkSync(target, lib, linkType); }
  catch (error) {
    if (error.code !== 'EPERM') throw error;
    t.skip('creating a fixture directory link failed with EPERM');
    return;
  }
  assert.throws(() => zigToolchain(root), /redirected Zig path/i);
  const alias = join(root, 'alias');
  symlinkSync(root, alias, linkType);
  assert.throws(() => zigToolchain(alias), /redirected Zig path/i);
});

test('Zig is opt-in and the version probe uses only the selected executable', { skip }, t => {
  const { root, compiler } = fixture(t);
  const zig = zigToolchain(root);
  assert.equal(detect('hello.zig'), null);
  assert.equal(detect('hello.zig', { platform: zig.platform }), null);
  assert.equal(detect('hello.ZIG', { zig, platform: zig.platform }).compiler, 'zig');
  const source = new URL('./hello.zig', import.meta.url);
  for (const action of ['build', 'run']) assert.equal(main([action, realpathSync.native(source)]), 2);
  assert.equal(main(['--zig-root', root, 'doctor']), 2);
  const probe = (command, args, options) => {
    assert.equal(command, compiler);
    assert.deepEqual(args, ['version']);
    assert.equal(options.cwd, root);
    assert.equal(options.shell, false);
    assert.equal(options.env.PATH, '');
    assert.ok(!Object.keys(options.env).some(key => /^zig/i.test(key)));
    return { status: 0, stdout: '0.17.1\r\n' };
  };
  checkZigVersion(zig, probe);
  assert.throws(() => checkZigVersion(zig, () => ({ status: 0, stdout: '0.17.1-dev' })), /report Zig 0\.17\.1/);
  assert.throws(() => checkZigVersion(zig, () => ({ status: 1, stdout: '0.17.1' })), /report Zig 0\.17\.1/);
  const blocked = new Error('spawn EPERM');
  assert.throws(() => checkZigVersion(zig, () => ({ error: blocked })), blocked);
  assert.deepEqual(readdirSync(root).sort(), ['result.json', 'tools']);
});

test('Zig builds use fresh isolated directories and validate output without replacing older files', { skip }, t => {
  const { root, compiler } = fixture(t);
  const workspace = join(root, 'workspace');
  mkdirSync(workspace);
  const source = join(root, "hello ' [&$].zig");
  const sourceText = 'pub fn main() void {}\n';
  writeFileSync(source, sourceText);
  const zig = zigToolchain(root);
  const selected = { root, zig, platform: zig.platform };
  const adapter = detect(source, selected);
  const build = spawn => buildZig(source, selected, adapter, spawn).moduleFile;
  const success = (command, args, { cwd, env, shell }) => {
    assert.equal(command, compiler);
    assert.equal(shell, false);
    assert.equal(dirname(cwd), workspace);
    assert.match(relative(workspace, cwd), /^zig-/);
    const out = join(cwd, "hello ' [&$].wasm");
    assert.deepEqual(args, ['build-exe', source, '-target', 'wasm32-wasi', '-lc', '-fstrip', '-femit-bin=' + out,
      '--cache-dir', join(cwd, 'local-cache'), '--global-cache-dir', join(cwd, 'global-cache')]);
    for (const [key, name] of Object.entries({ HOME: 'home', USERPROFILE: 'home', TMPDIR: 'tmp', TEMP: 'tmp',
      ZIG_LOCAL_CACHE_DIR: 'local-cache', ZIG_GLOBAL_CACHE_DIR: 'global-cache' })) {
      assert.equal(env[key], join(cwd, name));
      assert.deepEqual(readdirSync(env[key]), []);
    }
    assert.equal(env.PATH, '');
    assert.equal(env.ZIG_LIB_DIR, undefined);
    writeFileSync(out, wasm, { flag: 'wx' });
    return { status: 0 };
  };
  const first = build(success);
  assert.notEqual(first, build(success));
  assert.equal(build(() => ({ status: 17 })), 17);
  assert.throws(() => build(() => ({ status: 0 })), /valid WebAssembly module/);
  assert.throws(() => build((_command, args) => {
    writeFileSync(args.find(arg => arg.startsWith('-femit-bin=')).slice('-femit-bin='.length), 'garbage');
    return { status: 0 };
  }), /valid WebAssembly module/);
  assert.deepEqual(readFileSync(first), wasm);
  assert.equal(readFileSync(source, 'utf8'), sourceText);
  assert.equal(readdirSync(workspace).length, 5);
});
