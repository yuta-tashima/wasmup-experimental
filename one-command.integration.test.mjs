import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { commandAvailable } from './cli.mjs';

const root = dirname(fileURLToPath(import.meta.url));
for (const [language, source, expected, compiler] of [
  ['C', 'hello.c', /Hello from WASMUP/, 'clang'],
  ['C++', 'hello_cpp.cpp', /Hello from C\+\+ WASMUP/, 'clang++'],
  ['Rust', 'hello_rust.rs', /Hello from Rust WASMUP/, 'rustc'],
  ['Go', 'hello_go.go', /Hello from Go WASMUP/, 'tinygo'],
]) {
  test('one-command run: ' + language, { skip: !(commandAvailable(compiler) && commandAvailable('wasmtime')) }, () => {
    const run = spawnSync(process.execPath, [join(root, 'cli.mjs'), 'run', join(root, source)], { cwd: root, encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, expected);
  });
}
