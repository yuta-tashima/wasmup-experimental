import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sandboxToolchain } from './sandbox-toolchain.mjs';

const root = fileURLToPath(new URL('.', import.meta.url));
const installed = process.env.WASMUP_TEST_TOOLCHAIN_ROOT;
const skip = installed && process.env.WASMUP_CMAKE && process.env.WASMUP_NINJA ? false :
  'set WASMUP_TEST_TOOLCHAIN_ROOT, WASMUP_CMAKE and WASMUP_NINJA explicitly';

test('CMake and Ninja build the C/C++ sample and selected Wasmtime runs it', { skip }, () => {
  const toolchainRoot = resolve(installed);
  const selected = sandboxToolchain(toolchainRoot);
  const workspace = realpathSync.native(join(selected.root, 'workspace'));
  const base = join(root, '.sandbox', 'workspace');
  mkdirSync(base, { recursive: true });
  const cwd = mkdtempSync(join(base, 'cmake-integration-'));
  const source = join(cwd, 'sample source with spaces');
  mkdirSync(source);
  const files = ['CMakeLists.txt', 'main.cpp', 'message.c'];
  for (const file of files) copyFileSync(join(root, 'examples', 'project-cmake', file), join(source, file));
  const snapshot = () => readdirSync(source).sort().map(file => [file, readFileSync(join(source, file))]);
  const original = snapshot();
  const selectionFile = join(cwd, 'selection.json');
  writeFileSync(selectionFile, JSON.stringify({ version: 1, toolchainRoot }));
  const target = 'hello-project-cmake';
  const input = join(relative(cwd, source), 'CMakeLists.txt');
  const greeting = 'Hello from a WASMUP CMake project';
  const invoke = (...args) => {
    const result = spawnSync(process.execPath, [join(root, 'cli.mjs'), ...args], {
      cwd, encoding: 'utf8', shell: false, timeout: 120000,
    });
    assert.ifError(result.error);
    return result;
  };
  const artifacts = new Set();
  for (const [action, selection] of [
    ['build-cmake', ['--toolchain-root', toolchainRoot]],
    ['run-cmake', ['--selection-file', selectionFile]],
  ]) {
    const result = invoke(...selection, action, input, target);
    assert.equal(result.status, 0, result.stderr + result.stdout);
    const output = result.stdout.trim().split(/\r?\n/);
    const built = output.filter(line => line.startsWith('Built: '));
    assert.equal(built.length, 1, result.stdout);
    const artifact = built[0].slice('Built: '.length);
    assert.match(relative(workspace, artifact), /^cmake-[^\\/]+[\\/]bin[\\/]hello-project-cmake\.wasm$/);
    assert.ok(WebAssembly.validate(readFileSync(artifact)));
    assert.ok(!artifacts.has(artifact));
    artifacts.add(artifact);
    assert.equal(output.includes(greeting), action === 'run-cmake');
    assert.deepEqual(snapshot(), original);
  }
  const flags = invoke('--selection-file', selectionFile, 'run-cmake', input, target, '--verbose');
  assert.equal(flags.status, 2, flags.stderr);
  const missing = invoke('--selection-file', selectionFile, 'run-cmake', input, 'missing-target');
  assert.ok(missing.status > 0, missing.stderr + missing.stdout);
  assert.doesNotMatch(flags.stdout + missing.stdout, /^Built: /m);
  assert.ok(!missing.stdout.includes(greeting));
  assert.deepEqual(snapshot(), original);
});
