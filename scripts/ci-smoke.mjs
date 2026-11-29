// Manual CI smoke check; an explicit retained run may also be checked locally.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sandboxToolchain } from '../sandbox-toolchain.mjs';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
assert.ok((['win32', 'linux'].includes(process.platform) && process.arch === 'x64') ||
  (process.platform === 'darwin' && process.arch === 'arm64'), 'Requires Windows/Linux x64 or macOS arm64');
assert.ok(process.argv.length <= 3, 'Usage: node scripts/ci-smoke.mjs [successful-run]');
let run = process.argv[2];
if (!run) {
  const prefix = process.platform === 'win32' ? 'c-hello-' : process.platform === 'darwin' ? 'macos-c-hello-' : 'linux-c-hello-';
  const runs = readdirSync(join(root, '.sandbox'), { withFileTypes: true })
    .filter(entry => entry.isDirectory() && entry.name.startsWith(prefix));
  assert.equal(runs.length, 1, 'Expected exactly one fresh installer run');
  run = join(root, '.sandbox', runs[0].name);
}
run = resolve(run);
sandboxToolchain(run); // Requires PASS, exact Hello receipt, pinned digests and installed files.
const receipt = JSON.parse(readFileSync(join(run, 'result.json'), 'utf8').replace(/^\uFEFF/, ''));
assert.deepEqual(receipt.cppOutput, ['Hello from C++ WASMUP'], 'Installer must validate C++ before PASS');
console.log(`Host: ${process.platform}/${process.arch}; Node: ${process.version}; selected: ${run}`);

function invoke(...args) {
  const result = spawnSync(process.execPath, [join(root, 'cli.mjs'), '--toolchain-root', run, ...args], {
    cwd: join(run, 'workspace'), encoding: 'utf8', timeout: 60000,
    env: { ...process.env, PATH: '', Path: '' },
  });
  process.stdout.write(result.stdout ?? '');
  process.stderr.write(result.stderr ?? '');
  assert.ifError(result.error);
  assert.equal(result.status, 0, `CLI ${args[0]} failed (signal: ${result.signal})`);
  return result.stdout.trim().split(/\r?\n/);
}

const doctor = invoke('doctor');
// Windows doctor returns zero even for missing tools; check required probes explicitly.
for (const tool of ['clang', 'clang++', 'wasmtime']) {
  assert.ok(doctor.some(line => line.startsWith(`${tool}: available (${run}`)), `${tool} probe failed`);
}
for (const [source, expected] of [['hello.c', 'Hello from WASMUP'], ['hello_cpp.cpp', 'Hello from C++ WASMUP']]) {
  const output = invoke('run', join(root, source));
  assert.equal(output.length, 2, 'Expected build path and exact runtime Hello output');
  assert.ok(output[0].startsWith('Built: '), 'Missing build result: ' + source);
  assert.equal(output[1], expected);
  const module = output[0].slice('Built: '.length);
  assert.deepEqual(invoke('run', module), [expected]);
}
console.log('PASS: selected doctor and C/C++ Hello with empty child PATH');
