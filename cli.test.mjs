import test from 'node:test';
import assert from 'node:assert/strict';
import { detect, main, rustTargetAvailable } from './cli.mjs';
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
test('Python component source detection on all native hosts', () => {
  for (const platform of ['windows-x64','windows-arm64','linux-x64','linux-arm64','macos-x64','macos-arm64']) {
    assert.deepEqual(detect('hello.PY', { platform }), { language: 'Python', compiler: 'componentize-py', component: true });
  }
  assert.equal(detect('hello.py').compiler, 'componentize-py');
});
test('Python build and run reject missing source', () => {
  assert.equal(main(['build','hello.py']), 2);
  assert.equal(main(['run','hello.py']), 2);
});
test('unknown source', () => assert.equal(detect('hello.xyz'), null));
test('removed source adapter and legacy commands are unsupported', () => {
  assert.equal(detect('Hello.java'), null);
  for (const command of ['doctor-java', 'build-java', 'run-java']) assert.equal(main([command]), 2);
});
test('missing arguments', () => assert.equal(main(['build']), 2));
test('missing file', () => assert.equal(main(['build','nonexistent-source.c']), 2));
test('Rust WASI target checks compiler-specific standard libraries', () => {
  const probe = (command, args, options) => {
    assert.ok(command);
    assert.deepEqual(args, ['--print', 'target-libdir', '--target', 'wasm32-wasip1']);
    assert.equal(options.shell, false);
    return { status: 0, stdout: 'target libs\n' };
  };
  assert.equal(rustTargetAvailable(undefined, probe, path => {
    assert.equal(path, 'target libs');
    return ['libstd-a.rlib', 'libcore-b.rlib'];
  }), true);
  assert.equal(rustTargetAvailable(undefined, probe, () => ['libcore-b.rlib']), false);
  assert.equal(rustTargetAvailable(undefined, probe, () => { throw new Error('missing directory'); }), false);
});
test('Rust WASI target is unavailable on failed or empty compiler probe', () => {
  const unexpectedRead = () => assert.fail('must not read a directory');
  for (const result of [{ status: 1 }, { status: 0, stdout: ' ' }, { error: new Error('spawn failed'), status: null }]) {
    assert.equal(rustTargetAvailable(undefined, () => result, unexpectedRead), false);
  }
});
test('C/C++ selected toolchain does not fall back to Rust on PATH', () => {
  assert.equal(rustTargetAvailable({ platform: 'linux-x64' }, () => assert.fail('must not invoke compiler')), false);
});

for (const platform of ['linux-x64', 'macos-arm64']) {
  test(platform + ' allows Rust only when explicitly selected', () => {
    const selected = { platform, sdkRoot: 'sdk' };
    assert.equal(detect('hello.rs', selected), null);
    assert.equal(detect('hello.rs', { ...selected, rust: {} }).compiler, 'rustc');
    assert.equal(detect('hello.go', { ...selected, rust: {} }), null);
    assert.equal(detect('hello.c', selected).compiler, 'clang');
  });
}

test('usage documents Python commands and configuration', () => {
  const messages = [];
  const original = console.error;
  try {
    console.error = (...args) => messages.push(args.join(' '));
    assert.equal(main([]), 2);
  } finally { console.error = original; }
  const usage = messages.join('\n');
  for (const item of ['build <file.py>', 'run <file.py>', 'WASMUP_COMPONENTIZE_PY', 'WASMUP_PYTHON_WIT', 'WASI Preview 2']) assert.ok(usage.includes(item), item);
});
