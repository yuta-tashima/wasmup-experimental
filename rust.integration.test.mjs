import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { commandAvailable } from './cli.mjs';

const root = dirname(fileURLToPath(import.meta.url));
test('Rust -> WASI module -> Wasmtime', { skip: !(commandAvailable('rustc') && commandAvailable('wasmtime')) }, () => {
  const build = spawnSync(process.execPath, [join(root, 'cli.mjs'), 'build', join(root, 'hello_rust.rs')], { cwd: root, encoding: 'utf8' });
  assert.equal(build.status, 0, build.stderr);
  const run = spawnSync(process.execPath, [join(root, 'cli.mjs'), 'run', join(root, 'dist', 'hello_rust.wasm')], { cwd: root, encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /Hello from Rust WASMUP/);
});
