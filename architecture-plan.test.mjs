import test from 'node:test';
import assert from 'node:assert/strict';
import {architecturePlan} from './architecture-plan.mjs';
for(const host of ['linux/arm64','darwin/x64','win32/arm64']){
  test('expansion inventory: '+host,()=>{
    const p=architecturePlan(host);
    assert.equal(p.qualification,'not-tested');
    assert.equal(p.installSupported,false);
    assert.equal(p.readOnly,true);
    assert.equal(p.assets.tinygo===null,host==='win32/arm64');
    assert.equal(p.proposedLanguages.includes('TinyGo'),host!=='win32/arm64');
    assert.equal(Object.values(p.assets).filter(Boolean).length,host==='win32/arm64'?5:6);
  });
}
test('rejects unknown host',()=>assert.throws(()=>architecturePlan('linux/riscv64'),/Unknown/));
test('rejects changed URL, digest or qualification',()=>{
  const host='linux/arm64';
  for(const mutate of [
    p=>p.assets.sdk.url='http://example.com/'+p.assets.sdk.archive,
    p=>p.assets.sdk.sha256='bad',
    p=>p.qualification='passed'
  ]){
    const p=architecturePlan(host);mutate(p);
    assert.throws(()=>architecturePlan(host,{schemaVersion:1,status:'asset-inventory-only',hosts:{[host]:p}}));
  }
});
