import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { zigPlan } from './zig-plan.mjs';

const pins = [
  ['win32/x64', 'x86_64-windows', 'zip', 'b03f477a1943673e02aca0f570e8030dffd536ce1f45cbc4d3326ec31159562e', 100343666],
  ['win32/arm64', 'aarch64-windows', 'zip', '4789895bdb1e312a2ea73b2a7c0a0cc8d2ab62ba6976e834a7c54cf443377c15', 96063469],
  ['linux/x64', 'x86_64-linux', 'tar.xz', '3581863e3cbcfd0fce0efc682ce7e9e93da96668a977791d356a26d2a7e9b17a', 57411036],
  ['linux/arm64', 'aarch64-linux', 'tar.xz', 'a1546d5646eb184437918d6635ca6b762a0e889eac09cef720ee7a1ed3fe7795', 52977364],
  ['darwin/x64', 'x86_64-macos', 'tar.xz', '9af07b20319fbd0c92ee46ad23e81d6a782b1aaea2cfb8dcbff35f1d2c7ddbb7', 59496824],
  ['darwin/arm64', 'aarch64-macos', 'tar.xz', '75f1bc7a1e9852f17ec9a0c1895f767c4ec56d46bc8a834920eece1d0359dd8d', 54001240],
];

for (const [host, releaseHost, format, sha256, size] of pins) {
  test(`Zig plan pins the official ${host} asset`, () => {
    const directory = `zig-${releaseHost}-0.17.1`;
    const archive = `${directory}.${format}`;
    assert.deepEqual(zigPlan(host), {
      host, version: '0.17.1', source: 'https://ziglang.org/download/index.json',
      asset: { directory, archive, format, url: `https://ziglang.org/download/0.17.1/${archive}`, sha256, size },
      target: 'wasm32-wasi', destination: '.sandbox/zig-setup-<unique-id>', readOnly: true,
    });
  });
}

test('Zig plan rejects unsupported hosts and invalid pin metadata', () => {
  for (const host of ['win32/ia32', 'linux/riscv64', 'freebsd/x64', 'linux/x64/extra', 'toString/x64']) {
    assert.throws(() => zigPlan(host), /Unsupported Zig host/);
  }
  const [host, releaseHost, , sha256, size] = pins[0];
  const record = { zig: '0.17.1', source: 'https://ziglang.org/download/index.json', hosts: {} };
  for (const pin of [undefined, { sha256: 'bad', size }, { sha256, size: String(size) }, { sha256, size: 0 }]) {
    assert.throws(() => zigPlan(host, { ...record, hosts: { [releaseHost]: pin } }), /Invalid exact Zig pin/);
  }
  assert.throws(() => zigPlan(host, { ...record, zig: '0.17.0' }), /Unexpected Zig release/);
  assert.throws(() => zigPlan(host, { ...record, source: 'http://ziglang.org/download/index.json' }), /Unexpected Zig release/);
});

test('Zig plan CLI requires explicit plan mode and accepts an explicit host', () => {
  const script = fileURLToPath(new URL('./zig-plan.mjs', import.meta.url));
  const invoke = (...args) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });
  const plan = invoke('--plan', '--host', 'linux/arm64');
  assert.equal(plan.status, 0, plan.error?.message ?? plan.stderr);
  assert.deepEqual(JSON.parse(plan.stdout), zigPlan('linux/arm64'));
  for (const args of [[], ['--install'], ['--plan', '--install'], ['--plan', '--host'],
    ['--plan', '--host', 'linux/arm64', '--install']]) {
    const result = invoke(...args);
    assert.equal(result.status, 2);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /Usage/);
  }
});
