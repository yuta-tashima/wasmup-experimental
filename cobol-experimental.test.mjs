import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
const env = {...process.env};
delete env.WASMUP_COBOL_BASH;
const run = (args, options={}) => spawnSync(process.execPath,['cli.mjs',...args],{encoding:'utf8',...options});
test('COBOL requires explicit opt-in',()=>assert.equal(run(['run','research/cobol/hello.cob'],{env}).status,3));
test('COBOL guest arguments and stdin',{skip:!process.env.WASMUP_COBOL_BASH},()=>{
 const r=run(['run','research/cobol/args.cob','--','ARG'],{input:'INPUT\n'});
 assert.equal(r.status,0,r.stderr); assert.match(r.stdout,/^ARG:INPUT\r?$/m);
});
test('COBOL explicit directory mapping',{skip:!process.env.WASMUP_COBOL_BASH},()=>{
 const dir=mkdtempSync(join(tmpdir(),'wasmup-cobol-'));
 const r=run(['run','research/cobol/sequential.cob','--dir',dir+'::/']);
 assert.equal(r.status,0,r.stderr); assert.match(r.stdout,/^COBOL FILE OK\r?$/m);
 assert.equal(readFileSync(join(dir,'record.txt'),'utf8'),'COBOL FILE OK\n');
});
test('COBOL separate source modules',{skip:!process.env.WASMUP_COBOL_BASH},()=>{
 const r=run(['run','research/cobol/dynamic-arg-main.cob','research/cobol/dynamic-arg-sub.cob']);
 assert.equal(r.status,0,r.stderr); assert.match(r.stdout,/^0042\r?$/m);
});
test('COBOL rejects mixed source extensions',{skip:!process.env.WASMUP_COBOL_BASH},()=>{
 assert.equal(run(['build','research/cobol/hello.cob','hello.c']).status,2);
});

const fixtures = [
 ['registry','0001\nOTHER OK\nMISSING OK\n0002','dynamic-multi','separate-counter','dynamic-other'],
 ['argument count and return','0042\nRETURN OK','dynamic-args-main','dynamic-args-sub'],
 ['by value','0042\nRETURN OK','dynamic-value-main','dynamic-value-sub'],
 ['negative by value','0007\nRETURN OK','dynamic-negative-main','dynamic-value-sub'],
 ['by content','0012','dynamic-content-main','dynamic-arg-sub'],
 ['type guard','TYPE OK\n0012','dynamic-type-main','dynamic-value-sub'],
 ['hello','WASMUP COBOL OK','hello'],
 ['decimal','3703.69','decimal'],
 ['table','0060','table'],
 ['subcall','0042','subcall'],
 ['cancel literal','0001\n0002\n0001','cancel-state'],
 ['cancel variable','0001\n0002\n0001','cancel-variable'],
];
for (const [name, expected, ...sources] of fixtures) {
 test('COBOL '+name,{skip:!process.env.WASMUP_COBOL_BASH},()=>{
  const r=run(['run',...sources.map(s=>'research/cobol/'+s+'.cob')]);
  assert.equal(r.status,0,r.stderr); assert.match(r.stdout.replace(/\r/g,''),new RegExp('(?:^|\\n)'+expected.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'\\n'));
 });
}
test('COBOL extended sequential file',{skip:!process.env.WASMUP_COBOL_BASH},()=>{
 const dir=mkdtempSync(join(tmpdir(),'wasmup-cobol-'));
 const r=run(['run','research/cobol/file-extended.cob','--dir',dir+'::/']);
 assert.equal(r.status,0,r.stderr); assert.match(r.stdout.replace(/\r/g,''),/FIRST\nSECOND\nTHIRD/);
 assert.equal(readFileSync(join(dir,'extended-record.txt'),'utf8'),'FIRST\nSECOND\nTHIRD\n');
});
test('COBOL missing file status',{skip:!process.env.WASMUP_COBOL_BASH},()=>{
 const dir=mkdtempSync(join(tmpdir(),'wasmup-cobol-'));
 const r=run(['run','research/cobol/file-negative.cob','--dir',dir+'::/']);
 assert.equal(r.status,0,r.stderr); assert.match(r.stdout,/^35\r?$/m);
});
