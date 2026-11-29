import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join, dirname, extname } from 'node:path';
import { mkdirSync, copyFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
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
    const workspace = join(root, '.sandbox', 'workspace');
    mkdirSync(workspace, { recursive: true });
    // Dist output uses the source stem; isolate from parallel integration builds.
    const fixture = join(workspace, 'one-command-' + randomUUID() + extname(source));
    copyFileSync(join(root, source), fixture);
    const run = spawnSync(process.execPath, [join(root, 'cli.mjs'), 'run', fixture], { cwd: root, encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, expected);
  });
}
