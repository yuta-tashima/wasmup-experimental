import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync,
  rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildAssemblyScript, checkAssemblyScriptVersion, withAssemblyScript } from './assemblyscript-single-file.mjs';
import { detect, main } from './cli.mjs';

const checkout = realpathSync.native(fileURLToPath(new URL('.', import.meta.url)));
const host = `${process.platform}/${process.arch}`;
const skip = !/^(win32|linux|darwin)\/(x64|arm64)$/.test(host) || Number(process.versions.node.split('.')[0]) < 20;
const windows = process.platform === 'win32';
const platform = { win32: process.arch === 'arm64' ? 'windows-arm64' : undefined,
  linux: 'linux-' + process.arch, darwin: 'macos-' + process.arch }[process.platform];
const manifestDir = new URL('./scripts/assemblyscript-toolchain/', import.meta.url);
const lock = JSON.parse(readFileSync(new URL('package-lock.json', manifestDir), 'utf8'));
const packages = Object.keys(lock.packages[''].dependencies).map(name => {
  const { version, resolved, integrity } = lock.packages['node_modules/' + name];
  return { name, version, resolved, integrity };
});

// A module with one () -> () function exported as _start and one exported memory.
// Build variants with imports using single-byte section lengths and indices.
function wasmFixture({ namespace, name = 'proc_exit', kind = 0, memory = 'memory', start = '_start' } = {}) {
  const string = text => [text.length, ...Buffer.from(text)];
  const section = (id, content) => [id, content.length, ...content];
  return Buffer.from([
    0, 97, 115, 109, 1, 0, 0, 0,
    ...section(1, [2, 0x60, 0, 0, 0x60, 1, 0x7f, 0]),
    ...(namespace ? section(2, [1, ...string(namespace), ...string(name), kind, ...(kind === 2 ? [0, 1] : [1])]) : []),
    ...section(3, [1, 0]),
    ...section(5, [1, 0, 1]),
    ...section(7, [2, ...string(memory), 2, 0, ...string(start), 0, Number(!!namespace && kind === 0)]),
    ...section(10, [1, 2, 0, 11]),
  ]);
}

function fixture(t) {
  const directory = mkdtempSync(join(checkout, "wasmup AS fixture ' [&]-"));
  t.after(() => {
    assert.equal(dirname(realpathSync.native(directory)), checkout);
    rmSync(directory, { recursive: true });
  });
  const root = join(directory, 'as-install');
  const project = join(root, 'toolchain');
  const modules = join(project, 'node_modules');
  const compiler = join(modules, 'assemblyscript', 'bin', 'asc.js');
  const module = join(root, 'smoke', 'hello.wasm');
  const receipt = join(root, 'result.json');
  mkdirSync(dirname(compiler), { recursive: true });
  mkdirSync(dirname(module));
  for (const { name, version } of packages) {
    const dir = join(modules, name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name, version }));
  }
  for (const name of ['package.json', 'package-lock.json']) copyFileSync(new URL(name, manifestDir), join(project, name));
  writeFileSync(compiler, 'fixture compiler\n');
  writeFileSync(module, wasmFixture());
  const report = { status: 'PASS', schemaVersion: 1, run: root, host, version: '0.28.21',
    versionOutput: 'Version 0.28.21', target: 'wasm32-wasi', packages, compiler, module,
    node: join(dirname(process.execPath), windows ? 'node.exe' : 'node'), nodeVersion: process.versions.node,
    npmCli: join(directory, 'npm-cli.js'), npmVersion: '10.0.0',
    smoke: 'compiled and validated WASI Preview 1 WebAssembly' };
  writeFileSync(receipt, JSON.stringify(report));

  const cRoot = join(directory, 'c-install');
  const workspace = join(cRoot, 'workspace');
  const runtimeRoot = join(cRoot, 'runtime');
  const runtime = join(runtimeRoot, windows ? 'wasmtime.exe' : 'wasmtime');
  mkdirSync(workspace, { recursive: true });
  mkdirSync(runtimeRoot);
  writeFileSync(runtime, '', { mode: 0o755 });
  writeFileSync(join(cRoot, 'result.json'), '{}');
  const selected = { root: cRoot, platform, runtimeRoot };
  const sourceDir = join(directory, 'source');
  mkdirSync(sourceDir);
  const source = join(sourceDir, "hello ' [&].ts");
  writeFileSync(source, 'export function greeting(): i32 { return 17; }\n');
  return { root, receipt, report, compiler, workspace, selected, source, project, modules, runtime };
}

test('AssemblyScript selection checks host, PASS receipt, exact paths, Node and all package pins', { skip }, t => {
  const { root, receipt, report, compiler, workspace, selected } = fixture(t);
  const select = () => withAssemblyScript(selected, root).assemblyScript;
  assert.deepEqual(select(), { compiler, version: report.version, workspace });
  assert.throws(() => withAssemblyScript(undefined, root), /requires one C\/C\+\+/);
  assert.throws(() => withAssemblyScript({ ...selected, platform: 'wrong' }, root), /must match the host/);
  for (const change of [
    { host: host === 'win32/x64' ? 'win32/arm64' : 'win32/x64' }, { status: 'FAIL' }, { schemaVersion: 2 },
    { target: 'wasm32-freestanding' }, { version: '0.28.22' }, { versionOutput: '0.28.21' }, { run: 'relative' },
    { run: join(root, 'moved') }, { compiler: join(root, 'asc.js') }, { compiler: dirname(compiler) + '/../bin/asc.js' },
    { module: 'hello.wasm' }, { smoke: 'unverified' }, { npmCli: 'npm-cli.js' }, { npmVersion: '9.0.0' }, { npmVersion: '10.0.0\n' },
    { packages: [packages[0], packages[1], packages[1]] }, { packages: packages.slice(0, 2) },
    ...packages.flatMap(pin => ['version', 'integrity', 'resolved'].map(field => ({
      packages: packages.map(pkg => pkg === pin ? { ...pkg, [field]: 'unverified' } : pkg),
    }))),
  ]) {
    writeFileSync(receipt, JSON.stringify({ ...report, ...change }));
    assert.throws(select, /successful pinned AssemblyScript installer receipt/, JSON.stringify(change));
  }
  for (const change of [{ node: 'node' }, { node: join(root, basename(process.execPath)) }, { nodeVersion: '19.0.0' },
    { nodeVersion: process.versions.node + '-dev' }, { nodeVersion: '999.0.0' }]) {
    writeFileSync(receipt, JSON.stringify({ ...report, ...change }));
    assert.throws(select, /same native Node\.js/, JSON.stringify(change));
  }
  writeFileSync(receipt, '{');
  assert.throws(select, SyntaxError);
  assert.deepEqual(readdirSync(workspace), []);
});

test('AssemblyScript selection checks installed manifests, metadata, and ordinary files', { skip }, t => {
  const { root, compiler, project, modules, runtime, selected } = fixture(t);
  const select = () => withAssemblyScript(selected, root);
  for (const name of ['package.json', 'package-lock.json']) {
    const file = join(project, name);
    const original = readFileSync(file);
    writeFileSync(file, '{}');
    assert.throws(select, /manifest differs/);
    writeFileSync(file, original);
  }
  for (const { name, version } of packages) {
    const manifest = join(modules, name, 'package.json');
    for (const bad of [{ name: 'unexpected', version }, { name, version: '0.0.0' }]) {
      writeFileSync(manifest, JSON.stringify(bad));
      assert.throws(select, /Installed package does not match/);
    }
    writeFileSync(manifest, JSON.stringify({ name, version }));
  }
  for (const file of [compiler, runtime, join(root, 'result.json')]) {
    renameSync(file, file + '.backup');
    assert.throws(select, { code: 'ENOENT' });
    mkdirSync(file);
    assert.throws(select, /Unexpected file type or redirected path/);
    rmSync(file, { recursive: true });
    renameSync(file + '.backup', file);
  }
  const extra = join(modules, 'unexpected');
  mkdirSync(extra);
  assert.throws(select, /only the three pinned/);
  rmSync(extra, { recursive: true });
  mkdirSync(join(modules, 'long', 'node_modules'));
  assert.throws(select, /Unexpected nested package/);
});

test('AssemblyScript selection rejects redirected run and package directories', { skip }, t => {
  const { root, modules, selected } = fixture(t);
  const type = windows ? 'junction' : 'dir';
  const alias = join(dirname(root), 'alias');
  try { symlinkSync(root, alias, type); }
  catch (error) {
    if (error.code !== 'EPERM') throw error;
    t.skip('creating a fixture directory link failed with EPERM');
    return;
  }
  assert.throws(() => withAssemblyScript(selected, alias), /redirected path/i);
  const folder = join(modules, 'long');
  const moved = join(dirname(root), 'long');
  renameSync(folder, moved);
  symlinkSync(moved, folder, type);
  assert.throws(() => withAssemblyScript(selected, root), /redirected path/i);
});

function assertIsolated({ cwd, env, shell }, workspace, prefix) {
  assert.equal(dirname(cwd), workspace);
  assert.ok(cwd.slice(workspace.length + 1).startsWith(prefix));
  assert.equal(shell, false);
  assert.equal(env.PATH, '');
  for (const [key, folder] of Object.entries({ HOME: 'home', USERPROFILE: 'home', APPDATA: 'home', LOCALAPPDATA: 'home',
    XDG_CACHE_HOME: 'cache', XDG_CONFIG_HOME: 'config', XDG_DATA_HOME: 'data', TMPDIR: 'tmp', TMP: 'tmp', TEMP: 'tmp' })) {
    assert.equal(env[key], join(cwd, folder));
    assert.deepEqual(readdirSync(env[key]), []);
  }
  assert.ok(!Object.keys(env).some(key => /^(node|npm|wasmtime)/i.test(key)));
}

test('AssemblyScript is opt-in and the selected version probe leaves no artifacts', { skip }, t => {
  const { root, compiler, source, workspace, selected } = fixture(t);
  const assemblyScript = withAssemblyScript(selected, root).assemblyScript;
  assert.equal(detect(source), null);
  for (const action of ['build', 'run']) assert.equal(main([action, source]), 2);
  for (const args of [['--as-root', 'doctor'], ['--as-root', root, '--as-root', root, 'doctor'],
    ['--as-root', root, 'doctor'], ['--as-root', root, 'run-project', 'asconfig.json'],
    ['--as-root', root, 'run', 'module.wasm'], ['--as-root', root, 'build', source, 'extra']]) {
    assert.equal(main(args), 2);
  }
  checkAssemblyScriptVersion(assemblyScript, (command, args, options) => {
    assert.equal(command, process.execPath);
    assert.deepEqual(args, [compiler, '--version']);
    assertIsolated(options, workspace, 'probe-as-');
    assert.equal(readdirSync(workspace).filter(name => name.startsWith('as-')).length, 0);
    return { status: 0, stdout: 'Version 0.28.21\r\n' };
  });
  for (const result of [{ status: 0, stdout: 'Version 0.28.22' }, { status: 1, stdout: 'Version 0.28.21' }]) {
    assert.throws(() => checkAssemblyScriptVersion(assemblyScript, () => result), /report AssemblyScript/);
  }
  const blocked = new Error('spawn EPERM');
  assert.throws(() => checkAssemblyScriptVersion(assemblyScript, () => ({ error: blocked })), blocked);
  assert.deepEqual(readdirSync(workspace), []);
});

test('AssemblyScript builds use literal arguments and fresh isolated workspaces', { skip }, t => {
  const { selected, root, compiler, source, workspace } = fixture(t);
  const input = readFileSync(source);
  const assemblyScript = withAssemblyScript(selected, root).assemblyScript;
  const keys = ['NODE_OPTIONS', 'NODE_PATH', 'npm_config_userconfig', 'NPM_CONFIG_CACHE', 'WASMTIME_HOME'];
  for (const key of keys) {
    const saved = process.env[key];
    process.env[key] = 'poison';
    t.after(() => { if (saved === undefined) delete process.env[key]; else process.env[key] = saved; });
  }
  const wasm = wasmFixture({ namespace: 'wasi_snapshot_preview1' });
  const spawn = (command, args, options) => {
    const { cwd } = options;
    assert.equal(command, process.execPath);
    assertIsolated(options, workspace, 'as-');
    assert.notEqual(cwd, dirname(source));
    const output = join(cwd, "hello ' [&].wasm");
    const config = join(cwd, 'asconfig.json');
    assert.deepEqual(args, [compiler, source, '--outFile', output, '--config', config,
      '--runtime', 'stub', '--use', 'abort=', '--exportStart', '_start']);
    assert.equal(readFileSync(config, 'utf8'), '{}\n');
    writeFileSync(output, wasm, { flag: 'wx' });
    return { status: 0 };
  };
  const first = buildAssemblyScript(source, assemblyScript, spawn).moduleFile;
  const second = buildAssemblyScript(source, assemblyScript, spawn).moduleFile;
  assert.notEqual(first, second);
  for (const file of [first, second]) assert.deepEqual(readFileSync(file), wasm);
  assert.deepEqual(readFileSync(source), input);
  assert.deepEqual(readdirSync(dirname(source)), ["hello ' [&].ts"]);
});

test('AssemblyScript rejects missing, linked, malformed, and non-WASI outputs and propagates compiler failures', { skip }, t => {
  const { selected, root, source } = fixture(t);
  const as = withAssemblyScript(selected, root).assemblyScript;
  const build = spawn => buildAssemblyScript(source, as, spawn).moduleFile;
  assert.equal(build(() => ({ status: 7 })), 7);
  assert.throws(() => build(() => ({ signal: 'SIGTERM' })), /terminated by SIGTERM/);
  const blocked = new Error('spawn EPERM');
  assert.throws(() => build(() => ({ error: blocked })), blocked);
  assert.throws(() => build(() => ({ status: 0 })), /regular AssemblyScript WebAssembly output/);
  assert.throws(() => build((_, args) => {
    linkSync(join(root, 'smoke', 'hello.wasm'), args[3]);
    return { status: 0 };
  }), /regular AssemblyScript WebAssembly output/);
  for (const [output, error] of [
    [Buffer.from('bad magic'), WebAssembly.CompileError],
    [wasmFixture({ memory: 'other' }), /export memory and _start/],
    [wasmFixture({ start: 'other' }), /export memory and _start/],
    [wasmFixture({ namespace: 'env', name: 'abort' }), /only WASI Preview 1 function imports/],
    [wasmFixture({ namespace: 'wasi_snapshot_preview1', name: 'unknown' }), /only WASI Preview 1 function imports/],
    [wasmFixture({ namespace: 'wasi_snapshot_preview1', name: 'fd_write', kind: 2 }), /only WASI Preview 1 function imports/],
  ]) {
    assert.throws(() => build((_, args) => {
      writeFileSync(args[3], output);
      return { status: 0 };
    }), error);
  }
  assert.equal(typeof build((_, args) => {
    writeFileSync(args[3], wasmFixture());
    return { status: 0 };
  }), 'string');
});
