import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, chmodSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sandboxToolchain } from './sandbox-toolchain.mjs';
import { commandAvailable, detect } from './cli.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const pins = JSON.parse(readFileSync(join(root, 'scripts/official-pins-macos-arm64.json'), 'utf8'));
const macos = process.platform === 'darwin' && process.arch === 'arm64';
function fixture(change = () => {}) {
  const base = join(root, '.sandbox/workspace');
  mkdirSync(base, { recursive: true });
  const run = mkdtempSync(join(base, 'macos-cli-'));
  const receipt = { platform: 'macos-arm64', status: 'PASS', run, output: ['Hello from WASMUP'], cppOutput: ['Hello from C++ WASMUP'],
    assets: pins.assets.map(a => ({ archive: a.archive, sha256: a.sha256, entries: 1 })) };
  change(receipt);
  writeFileSync(join(run, 'result.json'), JSON.stringify(receipt), { flag: 'wx' });
  mkdirSync(join(run, 'workspace'));
  for (const asset of pins.assets) {
    const tool = join(run, 'tools', asset.name, asset.directory, asset.name === 'wasi-sdk' ? 'bin/clang' : 'wasmtime');
    mkdirSync(dirname(tool), { recursive: true });
    // POSIX shell fixtures test wiring only, never stand in for real validation.
    const script = asset.name === 'wasi-sdk'
      ? '#!/bin/sh\nif [ "$1" = "--version" ]; then echo fixture-clang; exit 0; fi\nfor arg do out="$arg"; done\nprintf fixture-wasm > "$out"\n'
      : '#!/bin/sh\nif [ "$1" = "--version" ]; then echo fixture-wasmtime; else echo "Hello from WASMUP"; fi\n';
    writeFileSync(tool, script, { flag: 'wx' });
    chmodSync(tool, 0o755);
    if (asset.name === 'wasi-sdk') {
      const cpp = join(dirname(tool), 'clang++');
      writeFileSync(cpp, script, { flag: 'wx' });
      chmodSync(cpp, 0o755);
    }
  }
  mkdirSync(join(run, 'tools', pins.assets[0].name, pins.assets[0].directory, 'share/wasi-sysroot'), { recursive: true });
  return run;
}
function invoke(run, ...args) {
  return spawnSync(process.execPath, [join(root, 'cli.mjs'), '--toolchain-root', run, ...args], {
    cwd: join(run, 'workspace'), encoding: 'utf8', timeout: 30000,
    env: { ...process.env, PATH: '', Path: '' },
  });
}

test('macOS selected mode supports C/C++ and excludes other compilers', () => {
  const context = { platform: 'macos-arm64', sdkRoot: '/selected/sdk', runtimeRoot: '/selected/runtime' };
  assert.equal(detect('hello.c', context).compiler, 'clang');
  assert.equal(detect('hello.cpp', context).compiler, 'clang++');
  for (const file of ['hello.rs', 'hello.go']) assert.equal(detect(file, context), null);
  for (const tool of ['rustc', 'tinygo']) assert.equal(commandAvailable(tool, context), false);
});

test('macOS receipt cannot select macOS binaries on another host', { skip: macos }, () => {
  assert.throws(() => sandboxToolchain(fixture()), /macOS arm64 host/);
});

test('macOS CLI wiring with fixtures: empty PATH, doctor, unique builds, no fallback', { skip: !macos }, () => {
  const run = fixture();
  const selected = sandboxToolchain(run);
  assert.equal(selected.platform, 'macos-arm64');
  assert.ok(detect('hello.c', selected).args('out').includes('--sysroot=' + join(selected.sdkRoot, 'share/wasi-sysroot')));
  const doctor = invoke(run, 'doctor');
  assert.equal(doctor.status, 0, doctor.stderr);
  assert.match(doctor.stdout, /clang: available/);
  assert.match(doctor.stdout, /wasmtime: available/);
  assert.match(doctor.stdout, /clang\+\+: available/);
  assert.doesNotMatch(doctor.stdout, /\.exe|rustc|tinygo/);
  const before = readFileSync(join(run, 'result.json'));
  for (let i = 0; i < 2; i++) {
    const result = invoke(run, 'run', join(root, i === 0 ? 'hello.c' : 'hello_cpp.cpp'));
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Hello from WASMUP/);
  }
  assert.equal(readdirSync(join(run, 'workspace')).length, 2);
  assert.deepEqual(readFileSync(join(run, 'result.json')), before);
  assert.equal(invoke(run, 'run', join(root, 'hello.rs')).status, 2);
  for (const change of [r => { r.assets[0].sha256 = '0'.repeat(64); }, r => { r.status = 'FAIL'; }, r => { delete r.cppOutput; }, r => { r.cppOutput = ['wrong']; },
    r => { r.platform = 'darwin-x64'; }, r => { r.assets.pop(); }, r => { r.run = root; }]) {
    assert.equal(invoke(fixture(change), 'doctor').status, 2);
  }
  writeFileSync(join(selected.sdkRoot, 'bin/clang'), '#!/bin/sh\nexit 1\n');
  assert.equal(invoke(run, 'doctor').status, 3);
  writeFileSync(join(selected.sdkRoot, 'bin/clang++'), '#!/bin/sh\nexit 1\n');
  assert.equal(invoke(run, 'build', join(root, 'hello_cpp.cpp')).status, 3);
});

test('Python installer offline tests', () => {
  const command = process.platform === 'win32' ? 'py' : 'python3';
  const args = [...(process.platform === 'win32' ? ['-3'] : []), '-B', join(root, 'scripts/macos-installer-tests.py')];
  const result = spawnSync(command, args, { encoding: 'utf8', timeout: 60000 });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stdout + result.stderr);
});

const installed = process.env.WASMUP_TEST_MACOS_TOOLCHAIN_ROOT;
test('real macOS installed SDK and Wasmtime: doctor and run hello.c', { skip: !macos || !installed }, () => {
  const run = resolve(installed);
  sandboxToolchain(run);
  const doctor = invoke(run, 'doctor');
  assert.equal(doctor.status, 0, doctor.stderr);
  const result = invoke(run, 'run', join(root, 'hello.c'));
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /Hello from WASMUP/);
  const artifact = result.stdout.match(/Built: (.+)/)?.[1].trim();
  assert.ok(artifact);
  const module = invoke(run, 'run', artifact);
  assert.equal(module.status, 0, module.stderr);
  assert.equal(module.stdout.trim(), 'Hello from WASMUP');
});
