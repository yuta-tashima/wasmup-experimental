import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const checkout = realpathSync.native(fileURLToPath(new URL('.', import.meta.url)));
const installedC = process.env.WASMUP_TEST_TOOLCHAIN_ROOT;
const installedAS = process.env.WASMUP_TEST_AS_ROOT;
const skip = installedC && installedAS ? false : 'set WASMUP_TEST_TOOLCHAIN_ROOT and WASMUP_TEST_AS_ROOT explicitly';

function snapshot(directory) {
  return readdirSync(directory, { withFileTypes: true }).map(item => {
    const file = join(directory, item.name);
    return [item.name, item.isDirectory() ? snapshot(file) : readFileSync(file)];
  }).sort(([a], [b]) => a.localeCompare(b));
}

test('native AssemblyScript project builds and runs with explicit and saved core selections', { skip }, t => {
  const cRoot = resolve(installedC);
  const asRoot = resolve(installedAS);
  const workspace = realpathSync.native(join(cRoot, 'workspace'));
  const projectDirs = () => readdirSync(workspace).filter(name => name.startsWith('project-as-')).sort();
  const installedFiles = [join(asRoot, 'result.json'), join(asRoot, 'smoke', 'hello.wasm'), join(cRoot, 'result.json')];
  const installedSnapshot = installedFiles.map(file => readFileSync(file));

  const cwd = mkdtempSync(join(checkout, "AS project integration ' [&]-"));
  t.after(() => {
    assert.equal(dirname(realpathSync.native(cwd)), checkout);
    rmSync(cwd, { recursive: true });
  });
  const source = join(cwd, "source ' [literal] & project");
  cpSync(join(checkout, 'examples', 'project-as'), source, { recursive: true });
  const assembly = "assembly [&] '";
  renameSync(join(source, 'assembly'), join(source, assembly));
  const entry = "entry ' [literal] & main.ts";
  renameSync(join(source, assembly, 'main.ts'), join(source, assembly, entry));
  const manifest = join(source, 'wasmup-as.json');
  const manifestText = entry => JSON.stringify({ version: 1, entry: assembly + '/' + entry });
  writeFileSync(manifest, manifestText(entry));
  writeFileSync(join(source, 'main.wasm'), 'pre-existing source-side output');
  for (const dir of [cwd, source, join(source, assembly)]) writeFileSync(join(dir, 'asconfig.json'), 'invalid config');
  writeFileSync(join(source, assembly, 'broken.ts'), 'export function broken( {\n');
  writeFileSync(join(source, assembly, 'bindings.ts'),
    '@external("env", "binding")\ndeclare function binding(): void;\nbinding();\n');
  writeFileSync(join(source, assembly, 'exit.ts'),
    '@external("wasi_snapshot_preview1", "proc_exit")\ndeclare function proc_exit(code: i32): void;\nproc_exit(17);\n');
  const original = snapshot(source);

  const poison = join(cwd, 'poison');
  mkdirSync(poison);
  const exe = process.platform === 'win32' ? '.exe' : '';
  for (const name of ['node', 'asc', 'wasmtime']) writeFileSync(join(poison, name + exe), 'unexpected tool', { mode: 0o755 });
  const preload = join(poison, 'preload.cjs');
  writeFileSync(preload, 'process.env.NODE_OPTIONS = "--invalid-wasmup-test-option";\n');
  const overrides = ['PATH', 'NODE_PATH', 'npm_config_userconfig', 'NPM_CONFIG_CACHE', 'WASMTIME_HOME',
    'HOME', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA', 'XDG_CACHE_HOME', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'TEMP', 'TMP', 'TMPDIR'];
  const replaced = new Set(['NODE_OPTIONS', ...overrides.map(key => key.toUpperCase())]);
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !replaced.has(key.toUpperCase())));
  for (const key of overrides) env[key] = poison;
  const originalPoison = snapshot(poison);

  const core = ['--toolchain-root', cRoot];
  const as = ['--as-root', asRoot];
  const selection = join(cwd, 'selection.json');
  const selectionText = JSON.stringify({ version: 1, toolchainRoot: cRoot });
  writeFileSync(selection, selectionText);
  const saved = ['--selection-file', selection];
  const invalidAs = join(cwd, 'invalid-as');
  mkdirSync(invalidAs);
  writeFileSync(join(invalidAs, 'result.json'), '{"status":"FAIL"}');
  const input = relative(cwd, manifest);
  const invoke = (...args) => {
    const result = spawnSync(process.execPath, ['--require', preload, join(checkout, 'cli.mjs'), ...args],
      { cwd, env, encoding: 'utf8', shell: false, timeout: 120000 });
    assert.ifError(result.error);
    return result;
  };

  const before = projectDirs();
  for (const [args, message] of [
    [[...core, 'build-project', input], /requires --as-root/],
    [[...saved, 'run-project', input], /requires --as-root/],
    [[...as, 'build-project', input], /requires one C\/C\+\+/],
    [[...core, '--as-root', join(cwd, 'missing'), 'build-project', input], /Invalid --as-root/],
    [[...saved, '--as-root', invalidAs, 'run-project', input], /Invalid --as-root.*successful pinned AssemblyScript/],
    [[...core, ...as, 'build-project', input, '--transform', 'extra'], /--as-root requires/],
    [[...core, ...as, 'run-project', relative(cwd, join(source, 'asconfig.json'))], /--as-root requires/],
  ]) {
    const result = invoke(...args);
    assert.equal(result.status, 2, result.stderr + result.stdout);
    assert.match(result.stderr, message);
    assert.equal(result.stdout, '');
  }
  for (const malformed of ['{', '{"version":1,"version":1,"entry":"main.ts"}',
    '{"version":2,"entry":"main.ts"}', '{"version":1,"entry":"../outside.ts"}',
    '{"version":1,"entry":"main.ts","transform":"anything"}', manifestText('missing.ts')]) {
    writeFileSync(manifest, malformed);
    const result = invoke(...saved, ...as, 'run-project', input);
    assert.equal(result.status, 2, result.stderr + result.stdout);
    assert.match(result.stderr, /Invalid project manifest/);
    assert.equal(result.stdout, '');
    assert.equal(readFileSync(manifest, 'utf8'), malformed);
  }
  writeFileSync(manifest, manifestText(entry));
  assert.deepEqual(projectDirs(), before);
  assert.deepEqual(snapshot(source), original);

  const artifacts = new Map();
  function record(result, expectedOutput, wasiFunction) {
    const [built, ...output] = result.stdout.trim().split(/\r?\n/);
    assert.match(built, /^Built: /);
    assert.deepEqual(output, expectedOutput);
    const artifact = built.slice('Built: '.length);
    assert.match(relative(workspace, artifact), /^project-as-[^\\/]+[\\/]main\.wasm$/);
    assert.ok(!artifacts.has(artifact), 'previous artifact was reused');
    assert.equal(readFileSync(join(dirname(artifact), 'asconfig.json'), 'utf8'), '{}\n');
    const bytes = readFileSync(artifact);
    const module = new WebAssembly.Module(bytes);
    assert.deepEqual(WebAssembly.Module.imports(module), [
      { module: 'wasi_snapshot_preview1', name: wasiFunction, kind: 'function' },
    ]);
    assert.ok(WebAssembly.Module.exports(module).some(({ name, kind }) => name === '_start' && kind === 'function'));
    assert.ok(WebAssembly.Module.exports(module).some(({ name, kind }) => name === 'memory' && kind === 'memory'));
    artifacts.set(artifact, bytes);
  }

  for (const [selection, inputPath] of [[core, input], [saved, manifest]]) {
    const built = invoke(...selection, ...as, 'build-project', inputPath);
    assert.equal(built.status, 0, built.stderr + built.stdout);
    record(built, [], 'fd_write');
    const run = invoke(...selection, 'run-project', inputPath, ...as);
    assert.equal(run.status, 0, run.stderr + run.stdout);
    record(run, ['Hello from a WASMUP AssemblyScript project'], 'fd_write');
    assert.deepEqual(snapshot(source), original);
  }
  for (const [entry, message] of [
    ['broken.ts', /parse error|ERROR TS/i], ['bindings.ts', /only WASI Preview 1 function imports/],
  ]) {
    writeFileSync(manifest, manifestText(entry));
    const sourceBeforeFailure = snapshot(source);
    const result = invoke(...core, ...as, 'run-project', input);
    assert.ok(result.status > 0, result.stderr + result.stdout);
    assert.match(result.stderr, message);
    assert.equal(result.stdout, '');
    assert.deepEqual(snapshot(source), sourceBeforeFailure);
  }
  writeFileSync(manifest, manifestText('exit.ts'));
  const sourceBeforeExit = snapshot(source);
  const exited = invoke(...saved, ...as, 'run-project', input);
  assert.equal(exited.status, 17, exited.stderr + exited.stdout);
  record(exited, [], 'proc_exit');
  assert.deepEqual(snapshot(source), sourceBeforeExit);
  writeFileSync(manifest, manifestText(entry));

  for (const [file, bytes] of artifacts) assert.deepEqual(readFileSync(file), bytes);
  assert.deepEqual(snapshot(source), original);
  assert.deepEqual(snapshot(poison), originalPoison);
  assert.deepEqual(installedFiles.map(file => readFileSync(file)), installedSnapshot);
  assert.equal(readFileSync(selection, 'utf8'), selectionText);
});
