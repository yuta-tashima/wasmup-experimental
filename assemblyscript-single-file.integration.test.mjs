import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const checkout = realpathSync.native(fileURLToPath(new URL('.', import.meta.url)));
const installedC = process.env.WASMUP_TEST_TOOLCHAIN_ROOT;
const installedAS = process.env.WASMUP_TEST_AS_ROOT;
const skip = installedC && installedAS ? false : 'set WASMUP_TEST_TOOLCHAIN_ROOT and WASMUP_TEST_AS_ROOT explicitly';

test('native AssemblyScript selection, build and run preserve source, earlier artifacts, and guest exit status', { skip }, t => {
  const cRoot = resolve(installedC);
  const asRoot = resolve(installedAS);
  const workspace = realpathSync.native(join(cRoot, 'workspace'));
  const builds = () => readdirSync(workspace).filter(name => name.startsWith('as-')).sort();
  const before = builds();
  const installedFiles = [join(asRoot, 'result.json'), join(asRoot, 'smoke', 'hello.wasm'), join(cRoot, 'result.json')];
  const installerSnapshot = installedFiles.map(file => readFileSync(file));
  const compiler = join(asRoot, 'toolchain', 'node_modules', 'assemblyscript', 'bin', 'asc.js');

  const cwd = mkdtempSync(join(checkout, "AS integration ' [&]-"));
  t.after(() => {
    assert.equal(dirname(realpathSync.native(cwd)), checkout);
    rmSync(cwd, { recursive: true });
  });
  const source = join(cwd, "source ' [&]");
  const poison = join(cwd, 'poison');
  mkdirSync(source);
  mkdirSync(poison);
  const greeting = 'Hello from AssemblyScript WASMUP';
  const entry = "hello ' [&].ts";
  const smokeSource = readFileSync(join(checkout, 'hello_as.ts'), 'utf8');
  const greetingLiteral = JSON.stringify(greeting + '\n');
  assert.ok(smokeSource.includes(greetingLiteral));
  writeFileSync(join(source, entry), 'import { greeting } from "./greeting";\n' +
    smokeSource.replace(greetingLiteral, 'greeting()'));
  writeFileSync(join(source, 'greeting.ts'), `export function greeting(): string { return ${greetingLiteral}; }\n`);
  writeFileSync(join(source, "hello ' [&].wasm"), 'pre-existing source-side output');
  writeFileSync(join(source, 'asconfig.json'), 'invalid config');
  writeFileSync(join(source, 'bad.ts'), 'export function broken( {\n');
  writeFileSync(join(source, 'bindings.ts'), '@external("env", "binding")\ndeclare function binding(): void;\nbinding();\n');
  writeFileSync(join(source, 'exit.ts'), '@external("wasi_snapshot_preview1", "proc_exit")\n' +
    'declare function proc_exit(code: i32): void;\nproc_exit(17);\n');
  const exe = process.platform === 'win32' ? '.exe' : '';
  for (const name of ['asc', 'node', 'wasmtime']) writeFileSync(join(poison, name + exe), 'unexpected tool', { mode: 0o755 });
  const preload = join(poison, 'preload.cjs');
  // Poison NODE_OPTIONS after the CLI's Node process starts. Any child Node
  // inheriting the option would stop before running asc.js.
  writeFileSync(preload, 'process.env.NODE_OPTIONS = "--invalid-wasmup-test-option";\n');
  const envKeys = ['PATH', 'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP', 'TMPDIR',
    'XDG_CACHE_HOME', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'NODE_PATH', 'npm_config_userconfig', 'NPM_CONFIG_CACHE'];
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    key.toUpperCase() !== 'NODE_OPTIONS' && !envKeys.some(name => name.toUpperCase() === key.toUpperCase())));
  for (const key of envKeys) env[key] = poison;
  const snapshot = directory => readdirSync(directory).sort().map(file => [file, readFileSync(join(directory, file))]);
  const sourceSnapshot = snapshot(source);
  const poisonSnapshot = snapshot(poison);

  const cSelection = ['--toolchain-root', cRoot];
  const asSelection = ['--as-root', asRoot];
  const selectionFile = join(cwd, 'selection.json');
  const selectionText = JSON.stringify({ version: 1, toolchainRoot: cRoot });
  writeFileSync(selectionFile, selectionText);
  const savedSelection = ['--selection-file', selectionFile];
  const input = name => relative(cwd, join(source, name));
  const invoke = (...args) => {
    const result = spawnSync(process.execPath, ['--require', preload, join(checkout, 'cli.mjs'), ...args], {
      cwd, env, encoding: 'utf8', shell: false, timeout: 120000,
    });
    assert.ifError(result.error);
    return result;
  };
  const ordinaryDoctor = invoke(...cSelection, 'doctor');
  assert.equal(ordinaryDoctor.status, 0, ordinaryDoctor.stderr + ordinaryDoctor.stdout);
  assert.doesNotMatch(ordinaryDoctor.stdout, /^assemblyscript:/mi);
  const doctor = invoke(...savedSelection, ...asSelection, 'doctor');
  assert.equal(doctor.status, 0, doctor.stderr + doctor.stdout);
  assert.ok(doctor.stdout.split(/\r?\n/).includes(`assemblyscript: available (${compiler})`), doctor.stdout);
  for (const [args, message] of [
    [[...savedSelection, 'build', input(entry)], /requires --as-root/],
    [[...cSelection, 'run', input(entry)], /requires --as-root/],
    [[...cSelection, 'build', input(entry), '--as-root'], /requires one directory/],
    [[...cSelection, ...asSelection, ...asSelection, 'build', input(entry)], /requires one directory/],
    [[...asSelection, 'run', input(entry)], /requires one C\/C\+\+/],
    [[...cSelection, '--as-root', join(cwd, 'missing'), 'build', input(entry)], /Invalid --as-root/],
    [[...cSelection, '--as-root', source, 'run', input(entry)], /Invalid --as-root/],
    [[...cSelection, ...asSelection, 'build-project', input('asconfig.json')], /--as-root requires doctor/],
    [[...cSelection, 'build-project', input('asconfig.json')], /Invalid project manifest/],
  ]) {
    const result = invoke(...args);
    assert.equal(result.status, 2, result.stderr + result.stdout);
    assert.match(result.stderr, message);
    assert.doesNotMatch(result.stdout, /^Built: /m);
  }
  assert.deepEqual(builds(), before);

  const artifacts = new Map();
  function recordArtifact(result) {
    const outputs = result.stdout.split(/\r?\n/).filter(line => line.startsWith('Built: '));
    assert.equal(outputs.length, 1, result.stdout + result.stderr);
    const file = outputs[0].slice('Built: '.length);
    assert.match(relative(workspace, dirname(file)), /^as-[^\\/]+$/);
    const bytes = readFileSync(file);
    assert.ok(WebAssembly.validate(bytes));
    assert.equal(readFileSync(join(dirname(file), 'asconfig.json'), 'utf8'), '{}\n');
    assert.ok(!artifacts.has(file), file);
    artifacts.set(file, bytes);
  }
  for (const selection of [cSelection, savedSelection]) {
    const build = invoke(...selection, ...asSelection, 'build', input(entry));
    assert.equal(build.status, 0, build.stderr + build.stdout);
    assert.ok(!build.stdout.includes(greeting));
    recordArtifact(build);
    const run = invoke(...selection, 'run', input(entry), ...asSelection);
    assert.equal(run.status, 0, run.stderr + run.stdout);
    assert.ok(run.stdout.split(/\r?\n/).includes(greeting), run.stdout);
    recordArtifact(run);
  }
  for (const [name, message] of [['bad.ts', /parse error|ERROR TS/i], ['bindings.ts', /only WASI Preview 1 function imports/]]) {
    const failed = invoke(...cSelection, ...asSelection, 'run', input(name));
    assert.ok(failed.status > 0, failed.stderr + failed.stdout);
    assert.match(failed.stderr, message);
    assert.doesNotMatch(failed.stdout, /^Built: /m);
  }
  const exited = invoke(...cSelection, ...asSelection, 'run', input('exit.ts'));
  assert.equal(exited.status, 17, exited.stderr + exited.stdout);
  recordArtifact(exited);

  for (const [file, bytes] of artifacts) assert.deepEqual(readFileSync(file), bytes);
  assert.deepEqual(snapshot(source), sourceSnapshot);
  assert.deepEqual(snapshot(poison), poisonSnapshot);
  assert.deepEqual(installedFiles.map(file => readFileSync(file)), installerSnapshot);
  assert.equal(readFileSync(selectionFile, 'utf8'), selectionText);
});
