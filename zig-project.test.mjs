import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { main } from './cli.mjs';
import { buildZigProject, readZigProject } from './zig-project.mjs';

const base = new URL('./.sandbox/workspace/', import.meta.url);
const wasm = Buffer.from('0061736d01000000', 'hex');

function fixture(t) {
  mkdirSync(base, { recursive: true });
  const workspaceRoot = realpathSync.native(base);
  const root = mkdtempSync(join(workspaceRoot, "zig project ' [&$]-"));
  t.after(() => {
    assert.equal(dirname(realpathSync.native(root)), workspaceRoot);
    rmSync(root, { recursive: true });
  });
  const source = join(root, "source ' [&$]");
  const manifest = join(source, 'build.zig');
  const workspace = join(root, 'workspace');
  const compiler = join(root, "selected Zig ' [&$]", process.platform === 'win32' ? 'zig.exe' : 'zig');
  const selected = { root, zig: { compiler, target: 'wasm32-wasi' } };
  mkdirSync(source);
  mkdirSync(workspace);
  writeFileSync(manifest, 'project source');
  return { source, manifest, workspace, selected, compiler };
}

function writeArtifact(args, bytes = wasm, file = 'wasmup.wasm') {
  const prefix = args[args.indexOf('--prefix') + 1];
  const bin = join(prefix, 'bin');
  mkdirSync(bin, { recursive: true });
  const out = join(bin, file);
  writeFileSync(out, bytes, { flag: 'wx' });
  return out;
}

test('Zig accepts an explicit exact regular build.zig and rejects package metadata', t => {
  const { source, manifest, workspace } = fixture(t);
  assert.deepEqual(readZigProject(relative(process.cwd(), manifest)), { root: source });
  for (const input of [source, manifest + '/', manifest + '/.', join(source, 'Build.zig'), join(source, 'missing', 'build.zig')]) {
    assert.throws(() => readZigProject(input));
  }
  const zon = join(source, 'build.zig.zon');
  writeFileSync(zon, '.{}');
  assert.throws(() => readZigProject(manifest), /build\.zig\.zon.*unsupported/);
  rmSync(zon);
  const alternate = join(source, 'build.txt');
  renameSync(manifest, alternate);
  assert.throws(() => readZigProject(manifest), /existing regular file/);
  const wrongCase = join(source, 'Build.zig');
  renameSync(alternate, wrongCase);
  assert.throws(() => readZigProject(manifest), /existing regular file/);
  renameSync(wrongCase, alternate);
  mkdirSync(manifest);
  assert.throws(() => readZigProject(manifest), /existing regular file/);
  assert.deepEqual(readdirSync(workspace), []);
});

test('Zig project commands require a C/C++ selection and accept no extra project arguments', t => {
  const { manifest, workspace } = fixture(t);
  for (const action of ['build-project', 'run-project']) {
    assert.equal(main([action, manifest]), 2);
    assert.equal(main([action, manifest, '--zig-root']), 2);
    assert.equal(main([action, manifest, '--zig-root', workspace]), 2);
    assert.equal(main([action, manifest, 'other-target']), 2);
    assert.equal(main([action, manifest, '-Doptimize=ReleaseFast']), 2);
  }
  assert.deepEqual(readdirSync(workspace), []);
});

test('Zig project builds use the selected compiler and fresh output, package, cache and home directories', t => {
  const { source, manifest, workspace, selected, compiler } = fixture(t);
  const project = readZigProject(manifest);
  const invoke = () => buildZigProject(project, selected, (command, args, options) => {
    const { cwd, env } = options;
    const directory = dirname(env.ZIG_LOCAL_CACHE_DIR);
    assert.equal(command, compiler);
    assert.deepEqual(options, { cwd: source, env, stdio: 'inherit', shell: false });
    assert.match(relative(workspace, directory), /^project-zig-[^\\/]+$/);
    const prefix = join(directory, 'install');
    const packages = join(directory, 'packages');
    assert.deepEqual(args, [
      'build', 'install', '-Dtarget=wasm32-wasi', '--prefix', prefix,
      '--cache-dir', join(directory, 'local-cache'),
      '--system', packages,
    ]);
    for (const [key, name] of Object.entries({
      HOME: 'home', USERPROFILE: 'home', LOCALAPPDATA: 'home', APPDATA: 'home',
      XDG_CACHE_HOME: 'cache', XDG_CONFIG_HOME: 'config', XDG_DATA_HOME: 'data',
      TEMP: 'tmp', TMP: 'tmp', TMPDIR: 'tmp', ZIG_LOCAL_CACHE_DIR: 'local-cache', ZIG_GLOBAL_CACHE_DIR: 'global-cache',
    })) {
      assert.equal(env[key], join(directory, name));
      assert.deepEqual(readdirSync(env[key]), []);
    }
    assert.equal(env.PATH, '');
    assert.equal(env.ZIG_LIB_DIR, undefined);
    assert.deepEqual(readdirSync(packages), []);
    writeArtifact(args);
    return { status: 0 };
  });
  const first = invoke();
  const second = invoke();
  assert.equal(first.moduleFile, join(dirname(first.env.HOME), 'install', 'bin', 'wasmup.wasm'));
  assert.notEqual(first.moduleFile, second.moduleFile);
  assert.notEqual(first.env.TMP, second.env.TMP);
  assert.deepEqual(readFileSync(first.moduleFile), wasm);
  assert.deepEqual(readFileSync(second.moduleFile), wasm);
  assert.deepEqual(readdirSync(source), ['build.zig']);
  assert.equal(readFileSync(manifest, 'utf8'), 'project source');
});

test('Zig project validation refuses a workspace inside the source before writing or spawning', t => {
  const { workspace, selected } = fixture(t);
  for (const root of [selected.root, workspace]) {
    assert.throws(() => buildZigProject({ root }, selected, () => assert.fail('unexpected spawn')), /outside the Zig source/);
  }
  assert.deepEqual(readdirSync(workspace), []);
});

test('Zig project failures never reuse a source-side artifact or a prior build', t => {
  const { source, manifest, selected } = fixture(t);
  const old = join(source, 'zig-out', 'bin', 'wasmup.wasm');
  mkdirSync(dirname(old), { recursive: true });
  writeFileSync(old, wasm);
  const build = spawn => buildZigProject(readZigProject(manifest), selected, spawn).moduleFile;
  const good = build((_command, args) => {
    writeArtifact(args);
    return { status: 0 };
  });
  assert.equal(build(() => ({ status: 17 })), 17);
  assert.throws(() => build(() => ({ status: 0 })), /output directory is missing or redirected/);
  for (const [bytes, name] of [['broken', 'wasmup.wasm'], [wasm, 'other.wasm'], [wasm, 'wasmup']]) {
    assert.throws(() => build((_command, args) => {
      writeArtifact(args, bytes, name);
      return { status: 0 };
    }), /did not produce a valid WebAssembly module/);
  }
  assert.throws(() => build(() => ({ signal: 'SIGTERM' })), /Zig project build terminated by SIGTERM/);
  const blocked = new Error('spawn EPERM');
  assert.throws(() => build(() => ({ error: blocked })), blocked);
  assert.deepEqual(readFileSync(old), wasm);
  assert.deepEqual(readFileSync(good), wasm);
  assert.equal(readFileSync(manifest, 'utf8'), 'project source');
});

test('Zig project validation rejects a redirected output directory', t => {
  const { manifest, selected } = fixture(t);
  let blocked = false;
  const build = () => buildZigProject(readZigProject(manifest), selected, (_command, args) => {
    const bin = dirname(writeArtifact(args));
    const redirected = bin + '-redirected';
    renameSync(bin, redirected);
    try { symlinkSync(redirected, bin, process.platform === 'win32' ? 'junction' : 'dir'); }
    catch (error) {
      if (error.code !== 'EPERM') throw error;
      blocked = true;
      throw error;
    }
    return { status: 0 };
  });
  assert.throws(build, error => blocked ? error.code === 'EPERM' : /output directory is missing or redirected/.test(error.message));
  if (blocked) t.skip('creating a fixture directory link failed with EPERM');
});
