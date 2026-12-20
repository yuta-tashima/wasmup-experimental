import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {dirname,isAbsolute,join} from 'node:path';
import {fileURLToPath} from 'node:url';
const root=dirname(fileURLToPath(import.meta.url));
const compiler=process.env.WASMUP_FORTRAN_COMPILER;
const assembler=process.env.WASMUP_FORTRAN_WASM_AS;
const common=process.env.WASMUP_FORTRAN_COMMON_ROOT;
const enabled=[compiler,assembler,common].every(v=>v&&isAbsolute(v));
const opts={skip:!enabled,timeout:120000};
const invoke=(args,options=[ '--fortran-compiler',compiler,'--fortran-wasm-as',assembler ])=>
  spawnSync(process.execPath,[join(root,'cli.mjs'),'--toolchain-root',common,...options,...args],{cwd:root,encoding:'utf8',shell:false,timeout:110000});
const source=n=>join(root,'research','fortran',n);
function output(result,expected,status){
  assert.ifError(result.error);
  assert.equal(result.status,status,result.stderr);
  const m=/^Built: (.+)\r?$/m.exec(result.stdout);
  assert.ok(m,result.stdout);
  const bytes=readFileSync(m[1]);
  assert.ok(WebAssembly.validate(bytes));
  const mod=new WebAssembly.Module(bytes);
  assert.deepEqual(WebAssembly.Module.imports(mod).map(x=>x.module+'.'+x.name).sort(),
    ['wasi_snapshot_preview1.fd_write','wasi_snapshot_preview1.proc_exit']);
  assert.ok(WebAssembly.Module.exports(mod).some(e=>e.name==='_start'));
  const body=bytes.toString('latin1').toLowerCase();
  for(const val of [root,compiler,assembler,common,process.env.USERPROFILE,process.env.HOME].filter(v=>v&&v.length>5))
    for(const spelling of [val,val.replaceAll('\\','/')]) assert.ok(!body.includes(spelling.toLowerCase()),'Known host path embedded');
  if(expected!==null) assert.equal(result.stdout.trim().split(/\r?\n/).at(-1),expected);
}
test('Fortran doctor, standalone build and free form Hello',opts,()=>{
  const doctor=invoke(['doctor']);assert.equal(doctor.status,0,doctor.stderr);assert.match(doctor.stdout,/fortran: available/);
  output(invoke(['build',source('hello.f90')]),null,0);
  output(invoke(['run',source('hello.f90')]),'Hello from Fortran WASMUP',0);
});
test('Fortran integer arrays, floating point and fixed-form source',opts,()=>{
  output(invoke(['run',source('numerical.f90')]),'55',0);
  output(invoke(['run',source('floating.f90')]),'1.50000000',0);
  output(invoke(['run',source('fixed-simple.f')]),'42',0);
});
test('Fortran propagates STOP and rejects unsupported inputs and guest permissions',opts,()=>{
  output(invoke(['run',source('exit_test.f90')]),'STOP',7);
  const legacy=invoke(['run',source('legacy-labeled-do.f')]);
  assert.equal(legacy.status,1,legacy.stderr);
  assert.match(legacy.stderr,/Fortran build failed: LFortran WAT generation failed \(exit 1\)/);
  // Intel macOS's pinned upstream package emits a less specific diagnostic.
  // Still require the compiler-stage error, exit 1 and no generated Wasm.
  const diagnostic=process.platform==='darwin'&&process.arch==='x64'
    ? /visit_GoToTarget|Internal Compiler Error: Unhandled exception/ : /visit_GoToTarget/;
  assert.match(legacy.stderr,diagnostic);
  assert.ok(!legacy.stdout.includes('Built:'));
  assert.equal(invoke(['run',source('hello.f90'),'--','guest']).status,2);
  assert.equal(invoke(['run',source('hello.f90'),'--dir',root+'::/input']).status,2);
  assert.equal(invoke(['run',source('hello.f90')],[]).status,2);
  assert.equal(invoke(['run-project',source('hello.f90')]).status,2);
});
