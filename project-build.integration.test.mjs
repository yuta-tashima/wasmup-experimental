import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sandboxToolchain, withRust, withTinyGo } from './sandbox-toolchain.mjs';

const root = fileURLToPath(new URL('.', import.meta.url));
const installed = process.env.WASMUP_TEST_TOOLCHAIN_ROOT;
const rustInstalled = process.env.WASMUP_TEST_RUST_ROOT;
const tinygoInstalled = process.env.WASMUP_TEST_TINYGO_ROOT;
const skip = installed ? false : 'set WASMUP_TEST_TOOLCHAIN_ROOT to an existing successful C/C++ install run';

for (const [language, expected] of [['c', 'C'], ['cpp', 'C++']]) {
  test('real selected SDK builds and runs a multi-source ' + expected + ' project', { skip }, t => {
    const directory = resolve(installed);
    const { root: selected } = sandboxToolchain(directory);
    const workspace = realpathSync.native(join(selected, 'workspace'));
    const testBase = join(root, '.sandbox', 'workspace');
    mkdirSync(testBase, { recursive: true });
    const cwd = mkdtempSync(join(testBase, 'project-integration-'));
    const projectDir = "example ' [literal] & " + language;
    cpSync(join(root, 'examples', 'project-' + language), join(cwd, projectDir), { recursive: true });
    const manifest = join(projectDir, 'wasmup.json');
    const selectionFile = join(cwd, 'selection.json');
    writeFileSync(selectionFile, JSON.stringify({ version: 1, toolchainRoot: directory }), { flag: 'wx' });
    const selection = language === 'c' ? ['--toolchain-root', directory] : ['--selection-file', selectionFile];
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toUpperCase() !== 'PATH'));
    Object.assign(env, { PATH: '', CCC_OVERRIDE_OPTIONS: '+-###' });
    const invoke = (...args) => {
      const result = spawnSync(process.execPath, [join(root, 'cli.mjs'), ...selection, ...args], {
        cwd, encoding: 'utf8', shell: false, timeout: 60000, env,
      });
      assert.ifError(result.error);
      return result;
    };
    const artifacts = new Map();
    const greeting = 'Hello from a WASMUP ' + expected + ' project';
    for (const action of ['build-project', 'build-project', 'run-project']) {
      const result = invoke(action, manifest);
      assert.equal(result.status, 0, result.stderr + result.stdout);
      const [built, ...output] = result.stdout.trim().split(/\r?\n/);
      assert.match(built, /^Built: /);
      const artifact = built.slice('Built: '.length);
      assert.equal(basename(artifact), 'hello-project-' + language + '.wasm');
      assert.equal(dirname(dirname(artifact)), workspace);
      assert.match(basename(dirname(artifact)), /^project-.+/);
      assert.ok(!artifacts.has(artifact), 'previous artifact was reused');
      const bytes = readFileSync(artifact);
      assert.ok(WebAssembly.validate(bytes));
      artifacts.set(artifact, bytes);
      assert.deepEqual(output, action === 'run-project' ? [greeting] : []);
      t.diagnostic('Retained artifact: ' + artifact);
    }
    if (language === 'c') {
      const projectDirs = () => readdirSync(workspace).filter(name => name.startsWith('project-'));
      const before = projectDirs();
      const flags = invoke('build-project', manifest, '-O2');
      assert.equal(flags.status, 2, flags.stderr);
      assert.deepEqual(projectDirs(), before);
      assert.doesNotMatch(flags.stdout, /^Built: /m);

      writeFileSync(join(cwd, projectDir, 'src', 'main.c'), '#error project compile failure\n');
      const failed = invoke('run-project', manifest);
      assert.equal(failed.status, 1, failed.stderr);
      assert.match(failed.stderr, /project compile failure/);
      assert.equal(failed.stdout, '');
    }
    for (const [artifact, bytes] of artifacts) assert.deepEqual(readFileSync(artifact), bytes);
  });
}

test('real selected Cargo builds offline and runs Rust project with Wasmtime', {
  skip: installed && rustInstalled ? false : 'set WASMUP_TEST_TOOLCHAIN_ROOT and WASMUP_TEST_RUST_ROOT to existing successful install runs',
}, t => {
  const toolchainRoot = resolve(installed);
  const rustRoot = resolve(rustInstalled);
  const selected = withRust(sandboxToolchain(toolchainRoot), rustRoot);
  const workspace = realpathSync.native(join(selected.root, 'workspace'));
  const testBase = join(root, '.sandbox', 'workspace');
  mkdirSync(testBase, { recursive: true });
  const cwd = mkdtempSync(join(testBase, 'cargo-integration-'));
  const projectDir = "example ' [literal] & rust";
  const source = join(cwd, projectDir);
  cpSync(join(root, 'examples', 'project-rust'), source, { recursive: true });
  const manifest = join(projectDir, 'Cargo.toml');
  const selectionFile = join(cwd, 'selection.json');
  writeFileSync(selectionFile, JSON.stringify({ version: 1, toolchainRoot, rustRoot }), { flag: 'wx' });
  const direct = ['--toolchain-root', toolchainRoot, '--rust-root', rustRoot];
  const saved = ['--selection-file', selectionFile];
  const failedOverride = join(cwd, 'nonexistent override');
  const inheritedCargoHome = join(cwd, 'inherited-cargo-home');
  mkdirSync(inheritedCargoHome);
  writeFileSync(join(inheritedCargoHome, 'config.toml'), '[build]\nrustflags = ["--invalid-from-cargo-home"]\n');
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toUpperCase() !== 'PATH'));
  Object.assign(env, {
    PATH: '', CARGO_HOME: inheritedCargoHome, RUSTUP_HOME: failedOverride, RUSTUP_TOOLCHAIN: 'nonexistent',
    RUSTC: failedOverride, RUSTC_WRAPPER: failedOverride, RUSTC_WORKSPACE_WRAPPER: failedOverride,
    CARGO_TARGET_WASM32_WASIP1_LINKER: failedOverride, RUSTFLAGS: '--invalid-from-rustflags',
    CARGO_ENCODED_RUSTFLAGS: '--invalid-from-encoded-rustflags',
    CARGO_TARGET_DIR: join(source, 'unwanted-target'), CARGO_BUILD_BUILD_DIR: join(source, 'unwanted-build'),
  });
  const invoke = (selection, ...args) => {
    const result = spawnSync(process.execPath, [join(root, 'cli.mjs'), ...selection, ...args], {
      cwd, encoding: 'utf8', shell: false, timeout: 120000, env,
    });
    assert.ifError(result.error);
    return result;
  };
  const lock = join(source, 'Cargo.lock');
  const entryPoint = join(source, 'src', 'main.rs');
  const sourceState = () => ({
    rootEntries: readdirSync(source).sort(), srcEntries: readdirSync(join(source, 'src')).sort(),
    contents: [lock, join(cwd, manifest), entryPoint, join(source, 'src', 'message.rs')].map(path => readFileSync(path)),
  });
  const original = sourceState();
  const artifacts = new Map();
  for (const [action, selection, input] of [
    ['build-project', direct, manifest],
    ['build-project', saved, join(cwd, manifest)],
    ['run-project', saved, manifest],
  ]) {
    const result = invoke(selection, action, input);
    assert.equal(result.status, 0, result.stderr + result.stdout);
    const [built, ...output] = result.stdout.trim().split(/\r?\n/);
    assert.match(built, /^Built: /);
    const artifact = built.slice('Built: '.length);
    assert.match(relative(workspace, artifact),
      /^project-[^\\/]+[\\/]target[\\/]wasm32-wasip1[\\/]debug[\\/]hello-project-rust\.wasm$/);
    assert.ok(!artifacts.has(artifact), 'previous artifact was reused');
    const bytes = readFileSync(artifact);
    assert.ok(WebAssembly.validate(bytes));
    artifacts.set(artifact, bytes);
    assert.deepEqual(output, action === 'run-project' ? ['Hello from a WASMUP Rust project'] : []);
    assert.deepEqual(sourceState(), original);
    t.diagnostic('Retained artifact: ' + artifact);
  }

  const missingRust = invoke(['--toolchain-root', toolchainRoot], 'build-project', manifest);
  assert.equal(missingRust.status, 2, missingRust.stderr);
  assert.match(missingRust.stderr, /requires a Rust toolchain/);
  const flags = invoke(saved, 'build-project', manifest, '--release');
  assert.equal(flags.status, 2, flags.stderr);
  assert.equal(missingRust.stdout + flags.stdout, '');

  writeFileSync(lock, original.contents[0].toString('utf8').replace('0.1.0', '9.1.0'));
  const stale = sourceState();
  const denied = invoke(saved, 'run-project', manifest);
  assert.notEqual(denied.status, 0, denied.stderr);
  assert.match(denied.stderr, /lock\s?file/i);
  assert.equal(denied.stdout, '');
  assert.deepEqual(sourceState(), stale);

  writeFileSync(lock, original.contents[0]);
  writeFileSync(entryPoint, 'compile_error!("project compile failure");\n');
  const broken = sourceState();
  const failed = invoke(saved, 'run-project', manifest);
  assert.notEqual(failed.status, 0, failed.stderr);
  assert.match(failed.stderr, /project compile failure/);
  assert.equal(failed.stdout, '');
  assert.deepEqual(sourceState(), broken);
  for (const [artifact, bytes] of artifacts) assert.deepEqual(readFileSync(artifact), bytes);
});

test('selected TinyGo builds a multi-file module offline and runs it with selected Wasmtime', {
  skip: installed && tinygoInstalled ? false : 'set WASMUP_TEST_TOOLCHAIN_ROOT and WASMUP_TEST_TINYGO_ROOT to existing successful install runs',
}, t => {
  const toolchainRoot = resolve(installed);
  const tinygoRoot = resolve(tinygoInstalled);
  const selected = withTinyGo(sandboxToolchain(toolchainRoot), tinygoRoot);
  const workspace = realpathSync.native(join(selected.root, 'workspace'));
  const base = join(root, '.sandbox', 'workspace');
  mkdirSync(base, { recursive: true });
  const cwd = mkdtempSync(join(base, 'tinygo-integration-'));
  const projectDir = "example ' [literal] & go";
  const source = join(cwd, projectDir);
  cpSync(join(root, 'examples', 'project-go'), source, { recursive: true });
  const manifest = join(projectDir, 'go.mod');
  const selectionFile = join(cwd, 'selection.json');
  writeFileSync(selectionFile, JSON.stringify({ version: 1, toolchainRoot, tinygoRoot }), { flag: 'wx' });
  const direct = ['--toolchain-root', toolchainRoot, '--tinygo-root', tinygoRoot];
  const saved = ['--selection-file', selectionFile];
  const unusable = join(cwd, 'nonexistent override');
  const work = join(cwd, 'go.work');
  writeFileSync(work, 'this workspace would break the build if read\n');
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toUpperCase() !== 'PATH'));
  Object.assign(env, {
    PATH: '', GOROOT: unusable, TINYGOROOT: unusable, WASMOPT: unusable,
    GOCACHE: unusable, GOMODCACHE: unusable, TINYGOCACHE: unusable,
    GOENV: unusable, GO111MODULE: 'off', GOFLAGS: '-unknown-inherited-flag', GOWORK: work,
    GOOS: 'invalid', GOARCH: 'invalid', GOEXPERIMENT: 'invalid', GOTOOLCHAIN: 'invalid',
    GONOPROXY: '*', GOPRIVATE: '*', TINYGO_GOCOMPATIBILITY: 'invalid',
  });
  const invoke = (selection, ...args) => {
    const result = spawnSync(process.execPath, [join(root, 'cli.mjs'), ...selection, ...args], {
      cwd, encoding: 'utf8', shell: false, timeout: 240000, env,
    });
    assert.ifError(result.error);
    return result;
  };
  const sourceState = () => ({
    entries: ['.', 'internal', 'internal/message'].map(path => readdirSync(join(source, path)).sort()),
    contents: ['go.mod', 'main.go', 'message.go', 'internal/message/message.go']
      .map(path => readFileSync(join(source, path))),
  });
  const original = sourceState();
  const artifacts = new Map();
  for (const [action, selection, input] of [
    ['build-project', direct, manifest],
    ['build-project', saved, join(cwd, manifest)],
    ['run-project', saved, manifest],
  ]) {
    const result = invoke(selection, action, input);
    assert.equal(result.status, 0, result.stderr + result.stdout);
    const [built, ...output] = result.stdout.trim().split(/\r?\n/);
    assert.match(built, /^Built: /);
    const artifact = built.slice('Built: '.length);
    assert.match(relative(workspace, artifact), /^project-[^\\/]+[\\/]main\.wasm$/);
    assert.ok(!artifacts.has(artifact), 'previous artifact was reused');
    const bytes = readFileSync(artifact);
    assert.ok(WebAssembly.validate(bytes));
    artifacts.set(artifact, bytes);
    assert.deepEqual(output, action === 'run-project' ? ['Hello from a WASMUP Go project'] : []);
    assert.deepEqual(sourceState(), original);
    t.diagnostic('Retained artifact: ' + artifact);
  }

  const missingTinyGo = invoke(['--toolchain-root', toolchainRoot], 'build-project', manifest);
  assert.equal(missingTinyGo.status, 2, missingTinyGo.stderr);
  assert.match(missingTinyGo.stderr, /requires a TinyGo toolchain/);
  const flags = invoke(saved, 'build-project', manifest, '-tags=extra');
  assert.equal(flags.status, 2, flags.stderr);
  assert.equal(missingTinyGo.stdout + flags.stdout, '');

  writeFileSync(join(source, 'main.go'), 'package main\nimport _ "example.invalid/unsupported-dependency"\nfunc main() {}\n');
  const broken = sourceState();
  const failed = invoke(saved, 'run-project', manifest);
  assert.notEqual(failed.status, 0, failed.stderr);
  assert.match(failed.stderr, /example\.invalid\/unsupported-dependency/);
  assert.equal(failed.stdout, '');
  assert.deepEqual(sourceState(), broken);
  for (const [artifact, bytes] of artifacts) assert.deepEqual(readFileSync(artifact), bytes);
});
