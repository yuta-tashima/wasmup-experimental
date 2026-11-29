import test from 'node:test';
import assert from 'node:assert/strict';
import { detect, main } from './cli.mjs';
test('C adapter', () => assert.equal(detect('hello.c').compiler, 'clang'));
test('C++ adapter', () => assert.equal(detect('hello.cpp').compiler, 'clang++'));
test('C++ detection preserves literal arguments and Preview 1 target', () => {
  const source = "a folder/hello ' [literal].CPP";
  const adapter = detect(source);
  assert.equal(adapter.compiler, 'clang++');
  const args = adapter.args('output folder/hello.wasm');
  assert.equal(args[0], '--target=wasm32-wasip1');
  assert.deepEqual(args.slice(-3), [source, '-o', 'output folder/hello.wasm']);
  assert.equal(detect('hello.cpp.exe'), null);
});
test('Rust adapter', () => assert.equal(detect('hello.rs').compiler, 'rustc'));
test('TinyGo adapter', () => assert.equal(detect('hello.go').compiler, 'tinygo'));
test('unknown source', () => assert.equal(detect('hello.py'), null));
test('missing arguments', () => assert.equal(main(['build']), 2));
test('missing file', () => assert.equal(main(['build','nonexistent-source.c']), 2));
