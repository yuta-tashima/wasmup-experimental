import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tinyGoPlan } from './tinygo-plan.mjs';

const pins = JSON.parse(readFileSync(new URL('./scripts/official-pins-tinygo.json',import.meta.url),'utf8'));
for (const host of ['win32/x64','linux/x64','linux/arm64','darwin/arm64','darwin/x64']) {
  test('TinyGo plan: '+host, () => {
    const plan = tinyGoPlan(host);
    assert.equal(plan.readOnly,true);
    assert.equal(plan.target,'wasi');
    assert.deepEqual(plan.versions,{tinygo:'0.44.0',go:'1.27.4',binaryen:'133'});
    assert.equal(plan.assets.length,3);
    assert.deepEqual(plan.assets,pins.hosts[host]);
  });
}
test('rejects unsupported host and altered pin metadata', () => {
  assert.throws(()=>tinyGoPlan('win32/arm64'),/Unsupported/);
  for(const change of [
    p=>p.go='1.27.3',
    p=>p.hosts['win32/x64'][0].sha256='invalid',
    p=>p.hosts['win32/x64'][1].url='http://go.dev/dl/go1.27.4.windows-amd64.zip',
    p=>p.hosts['win32/x64'][2].archive='../binaryen.tar.gz',
    p=>p.hosts['win32/x64'].pop(),
  ]) {
    const p=structuredClone(pins);change(p);
    assert.throws(()=>tinyGoPlan('win32/x64',p));
  }
});
test('plan CLI rejects install until implemented',()=>{
  const path=fileURLToPath(new URL('./tinygo-plan.mjs',import.meta.url));
  const r=spawnSync(process.execPath,[path,'--install'],{encoding:'utf8'});
  assert.equal(r.status,2);
  assert.match(r.stderr,/Usage/);
  assert.equal(r.stdout,'');
});
