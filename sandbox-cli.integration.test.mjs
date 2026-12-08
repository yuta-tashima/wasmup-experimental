import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync, copyFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sandboxToolchain } from './sandbox-toolchain.mjs';
import { detect, commandAvailable } from './cli.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const pins = JSON.parse(readFileSync(join(root, 'scripts', 'official-pins.json'), 'utf8'));
function invoke(args, cwd = root, checkout = root) {
  const result = spawnSync(process.execPath, [join(checkout, 'cli.mjs'), ...args], {
    cwd, encoding: 'utf8', timeout: 60000, env: { ...process.env, PATH: '', Path: '' },
  });
  assert.ifError(result.error);
  return result;
}
function fixture(t, change = () => {}, missing) {
  const base = join(root, '.sandbox', 'workspace');
  mkdirSync(base, { recursive: true });
  const directory = mkdtempSync(join(base, "cli selection ' [literal] "));
  const report = { status: 'PASS', run: directory, output: ['Hello from WASMUP'],
    assets: pins.assets.map(a => ({ archive: a.archive, sha256: a.sha256, entries: 1 })) };
  const encoded = change(report);
  writeFileSync(join(directory, 'result.json'), typeof encoded === 'string' ? encoded : JSON.stringify(report), { flag: 'wx' });
  for (const path of ['tools/wasi-sdk/wasi-sdk-34.0-x86_64-windows/bin/clang.exe',
    'tools/wasmtime/wasmtime-v50.0.1-x86_64-windows/wasmtime.exe']) {
    mkdirSync(dirname(join(directory, path)), { recursive: true });
    if (path !== missing) writeFileSync(join(directory, path), '', { flag: 'wx' });
  }
  mkdirSync(join(directory, 'tools/wasi-sdk/wasi-sdk-34.0-x86_64-windows/share/wasi-sysroot'), { recursive: true });
  mkdirSync(join(directory, 'workspace'));
  t.diagnostic('Retained fixture: ' + directory);
  return directory;
}

test('selection validates receipt and supplies the selected C sysroot without changing defaults', t => {
  const directory = fixture(t);
  const before = detect('hello.c').args('out.wasm');
  const selected = sandboxToolchain(directory);
  assert.ok(detect('hello.c', selected).args('out.wasm').includes('--sysroot=' + join(selected.sdkRoot, 'share', 'wasi-sysroot')));
  assert.ok(detect('hello_cpp.cpp', selected).args('out.wasm').includes('--sysroot=' + join(selected.sdkRoot, 'share', 'wasi-sysroot')));
  assert.equal(commandAvailable('rustc', selected), false);
  assert.equal(commandAvailable('tinygo', selected), false);
  assert.deepEqual(detect('hello.c').args('out.wasm'), before);
});

test('invalid or incomplete installs fail before tool execution with no fallback', t => {
  for (const change of [r => { r.status = 'FAIL'; }, r => { r.run = root; },
    r => { r.assets[0].sha256 = '0'.repeat(64); }, r => { r.assets.pop(); },
    r => { r.output = ['wrong']; }, r => { r.cppOutput = ['wrong']; }, r => { r.assets[0].entries = 0; }, () => '{']) {
    const directory = fixture(t, change);
    const result = invoke(['doctor', '--toolchain-root', directory]);
    assert.equal(result.status, 2, result.stderr);
    assert.match(result.stderr, /Invalid --toolchain-root/);
    assert.equal(result.stdout, '');
    assert.deepEqual(readdirSync(join(directory, 'workspace')), []);
  }
  const incomplete = fixture(t, undefined, 'tools/wasi-sdk/wasi-sdk-34.0-x86_64-windows/bin/clang.exe');
  assert.equal(invoke(['--toolchain-root', incomplete, 'doctor']).status, 2);
  const valid = fixture(t);
  assert.equal(invoke(['--toolchain-root', join(valid, 'workspace'), 'doctor']).status, 2);
  assert.equal(invoke(['doctor', '--toolchain-root']).status, 2);
  assert.equal(invoke(['doctor', '--toolchain-root', valid, '--toolchain-root', valid]).status, 2);
});

// Explicit opt-in avoids downloading, auto-selecting an install, or touching dist/.
const installed = process.env.WASMUP_TEST_TOOLCHAIN_ROOT;
test('real installed sandbox: doctor, source run, build, module run, repeated output preservation', {
  skip: !installed || process.platform !== 'win32',
}, t => {
  const directory = resolve(installed);
  sandboxToolchain(directory);
  const digest = file => createHash('sha256').update(readFileSync(file)).digest('hex');
  const preserved = [join(directory, 'result.json'), join(directory, 'workspace', 'hello.wasm')];
  const hashes = preserved.map(digest);
  // Isolate the CLI checkout so concurrent development-mode builds cannot
  // affect the assertion that selected mode preserves dist.
  const base = join(root, '.sandbox', 'workspace');
  mkdirSync(base, { recursive: true });
  const checkout = mkdtempSync(join(base, 'selected-cli-checkout-'));
  mkdirSync(join(checkout, 'scripts'));
  for (const name of ['cli.mjs', 'adapters.mjs', 'project-build.mjs', 'cargo-project.mjs', 'tinygo-project.mjs', 'cmake-project.mjs', 'zig-project.mjs', 'zig-single-file.mjs', 'zig-plan.mjs', 'assemblyscript-single-file.mjs', 'assemblyscript-project.mjs', 'polyglot-project.mjs', 'runtime.mjs', 'wasm-signatures.mjs', 'scripts/official-pins-zig.json', 'sandbox-toolchain.mjs', 'windows-user.mjs', 'scripts/official-pins.json']) {
    copyFileSync(join(root, name), join(checkout, name));
  }
  mkdirSync(join(checkout, 'dist'));
  writeFileSync(join(checkout, 'dist', 'sentinel.wasm'), 'preserve');
  const snapshotDist = () => existsSync(join(checkout, 'dist'))
    ? readdirSync(join(checkout, 'dist')).map(name => [name, digest(join(checkout, 'dist', name))]) : null;
  const distBefore = snapshotDist();
  const runSelected = (args, cwd = checkout) => invoke(args, cwd, checkout);
  const doctor = runSelected(['--toolchain-root', directory, 'doctor']);
  assert.equal(doctor.status, 0, doctor.stderr);
  for (const name of ['clang', 'clang++', 'wasmtime']) assert.ok(doctor.stdout.includes(name + ': available (' + directory));
  assert.match(doctor.stdout, /rustc: missing/);
  assert.match(doctor.stdout, /tinygo: missing/);
  assert.doesNotMatch(doctor.stdout, /\.toolchains/);
  for (const [source, expected, stem] of [['hello.c', 'Hello from WASMUP', 'hello'], ['hello_cpp.cpp', 'Hello from C++ WASMUP', 'hello_cpp']]) {
    for (const action of ['run', 'build']) {
      const result = runSelected([action, join(root, source), '--toolchain-root', directory], join(directory, 'workspace'));
      assert.equal(result.status, 0, result.stdout + result.stderr);
      if (action === 'run') assert.ok(result.stdout.trim().endsWith(expected));
      const artifact = result.stdout.match(/Built: (.+)/)?.[1].trim();
      assert.ok(artifact, result.stdout);
      assert.match(relative(join(directory, 'workspace'), artifact), /^cli-[^\\/]+[\\/][^\\/]+\.wasm$/);
      assert.equal(relative(join(directory, 'workspace'), artifact).split(/[\\/]/)[1], stem + '.wasm');
      preserved.push(artifact); hashes.push(digest(artifact));
      const module = runSelected(['--toolchain-root', directory, 'run', artifact]);
      assert.equal(module.status, 0, module.stderr);
      assert.equal(module.stdout.trim(), expected);
      t.diagnostic('Retained CLI artifact: ' + artifact);
    }
  }
  const unsupported = runSelected(['--toolchain-root', directory, 'run', join(root, 'hello.rs')]);
  assert.equal(unsupported.status, 3);
  assert.match(unsupported.stderr, /Required compiler missing: rustc/);
  assert.deepEqual(preserved.map(digest), hashes);
  assert.deepEqual(snapshotDist(), distBefore);
});
