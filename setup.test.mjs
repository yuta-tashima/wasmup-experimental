import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root=dirname(fileURLToPath(import.meta.url));
const supported=['win32/x64','linux/x64','linux/arm64','darwin/arm64','darwin/x64'].includes(process.platform+'/'+process.arch);
function invoke(...args) {
  const r=spawnSync(process.execPath,[join(root,'setup.mjs'),...args],{cwd:root,encoding:'utf8',timeout:60000});
  assert.ifError(r.error);
  return r;
}
test('Unified setup plan and invalid options do not install or select', {skip:!supported}, () => {
  const plan=invoke('--plan');
  assert.equal(plan.status,0,plan.stdout+plan.stderr);
  assert.match(plan.stdout,/PLAN ONLY: no changes/);
  assert.match(plan.stdout,/wasm32-wasip1/);
  assert.match(plan.stdout,/tinygo0\.44\.0/);
  const core=invoke('--plan-core');
  assert.equal(core.status,0,core.stderr);
  assert.doesNotMatch(core.stdout,/tinygo0\.44\.0/);
  const bad=invoke('--install','--select');
  assert.notEqual(bad.status,0);
  assert.doesNotMatch(bad.stdout,/SETUP PASS/);
});
test('Unified setup refuses missing receipts without creating a saved selection', {skip:!supported}, () => {
  const bad=invoke('--select',join(root,'missing-c-run'),join(root,'missing-rust-run'));
  assert.notEqual(bad.status,0);
  assert.doesNotMatch(bad.stdout,/SETUP PASS/);
});
