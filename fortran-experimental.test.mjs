import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,readFileSync,realpathSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import {buildFortran,fortranSource,selectFortran,validateFortranModule,fortranToolsFromReceipt} from './fortran-experimental.mjs';
import {main,detect} from './cli.mjs';

const name=s=>[Buffer.byteLength(s),...Buffer.from(s)];
const section=(id,bytes)=>[id,bytes.length,...bytes];
function moduleFixture(importName='fd_write',entry='_start'){
  return Buffer.from([0,97,115,109,1,0,0,0,
    ...section(1,[3,0x60,1,0x7f,0,0x60,4,0x7f,0x7f,0x7f,0x7f,1,0x7f,0x60,0,0]),
    ...section(2,[2,...name('wasi_snapshot_preview1'),...name('proc_exit'),0,0,
      ...name('wasi_snapshot_preview1'),...name(importName),0,1]),
    ...section(3,[1,2]),
    ...section(7,[1,...name(entry),0,2]),
    ...section(10,[1,2,0,0x0b])]);
}
function fixture(){
  // Retain the named, tiny fixture for diagnosis; no recursive deletion.
  const root=mkdtempSync(join(realpathSync.native(tmpdir()),'wasmup-fortran-unit-'));
  const compiler=join(root,'lfortran'),assembler=join(root,'wasm-as');
  const source=join(root,'source with spaces.f'),workspace=join(root,'workspace');
  for(const file of [compiler,assembler,source]) writeFileSync(file,'',{flag:'wx'});
  mkdirSync(workspace);
  return {root,compiler,assembler,source,workspace};
}
const candidateHost=['win32','linux','darwin'].includes(process.platform)&&
  ['x64','arm64'].includes(process.arch)&&!(process.platform==='win32'&&process.arch==='arm64');
test('Fortran requires explicit paired tools and does not change C or TinyGo detection',()=>{
  assert.ok(fortranSource('source.f90'));
  assert.ok(fortranSource('source.f'));
  for(const f of ['source.F90','source.for','source.f95','source.c',undefined]) assert.equal(fortranSource(f),false);
  assert.equal(detect('main.go').compiler,'tinygo');
  assert.equal(detect('main.c').compiler,'clang');
  assert.equal(main(['run','empty.f90']),2);
  assert.equal(main(['--fortran-compiler','relative','doctor']),2);
  assert.equal(main(['--fortran-wasm-as','relative','doctor']),2);
  assert.equal(main(['--fortran-compiler','relative','--fortran-compiler','again','doctor']),2);
  assert.equal(main(['--fortran-compiler','one','--fortran-wasm-as','two','--go-root','three','doctor']),2);
});
test('version selection rejects wrong LFortran version, architecture and Binaryen version',{skip:!candidateHost},()=>{
  const f=fixture(),target=process.arch==='x64'?'x86_64-test-os':'aarch64-test-os';
  const good=(file,args,opts)=>{
    assert.deepEqual(args,['--version']);assert.equal(opts.shell,false);
    assert.ok(!Object.keys(opts.env).some(k=>k.toUpperCase()==='PATH'));
    return {status:0,stdout:file===f.compiler?'LFortran version: 0.71.0\nDefault target: '+target+'\n':'wasm-as version 133 (version_133)\n'};
  };
  const tool=selectFortran(f.compiler,f.assembler,good);
  assert.equal(tool.compiler,f.compiler);assert.equal(tool.assembler,f.assembler);
  assert.throws(()=>selectFortran('relative',f.assembler,good),/absolute/);
  assert.throws(()=>selectFortran(f.compiler,f.assembler,()=>({status:0,stdout:'LFortran version: 0.70.0'})),/Expected upstream LFortran/);
  assert.throws(()=>selectFortran(f.compiler,f.assembler,()=>({status:0,stdout:'LFortran version: 0.71.0\nDefault target: bogus'})),/architecture/);
  assert.throws(()=>selectFortran(f.compiler,f.assembler,(file,args,opts)=>file===f.compiler?good(file,args,opts):{status:0,stdout:'wasm-as version 132'}),/Expected upstream Binaryen/);
});
test('WAT compilation isolates artifacts, uses fixed form, validates WASI imports and _start',()=>{
  const f=fixture();
  const tool={compiler:f.compiler,assembler:f.assembler};
  const output=buildFortran(f.source,{root:f.root},tool,{spawn(file,args,opts){
    assert.equal(opts.shell,false);
    assert.equal(opts.env.TMP,opts.cwd);
    assert.ok(!Object.keys(opts.env).some(k=>k.toUpperCase()==='PATH'));
    if(file===tool.compiler){
      assert.deepEqual(args,['--show-wat','--fixed-form',f.source]);
      return {status:0,stdout:Buffer.from('(module)')};
    }
    assert.equal(file,tool.assembler);
    assert.equal(readFileSync(args[0],'utf8'),'(module)');
    writeFileSync(args[2],moduleFixture(),{flag:'wx'});
    return {status:0};
  }});
  assert.equal(dirname(dirname(output)),f.workspace);
  assert.ok(WebAssembly.validate(readFileSync(output)));
  assert.throws(()=>validateFortranModule(moduleFixture('fd_read')),/Unexpected Fortran WASI imports/);
  assert.throws(()=>validateFortranModule(moduleFixture('fd_write','other')),/entry point/);
  assert.throws(()=>validateFortranModule(Buffer.from('bad')),/valid WebAssembly/);
  assert.throws(()=>buildFortran(f.source,{root:f.root},tool,{spawn:()=>({status:9,stderr:Buffer.from('compiler error')})}),/compiler error/);
  assert.throws(()=>buildFortran(f.source,{root:f.root},tool,{spawn:()=>({status:0,stdout:Buffer.from('not WAT')})}),/Expected bounded/);
});

test('Fortran receipt requires matching host, exact pins and relative tool paths',()=>{
 const f=fixture();
 if(!candidateHost){
   assert.throws(()=>fortranToolsFromReceipt(f.root),/No native Fortran installer/);
   return;
 }
 const host=process.platform+'/'+process.arch,windows=process.platform==='win32';
 const lock=readFileSync(new URL(windows?'./scripts/official-pins-fortran-win-x64.json':'./scripts/official-pins-fortran-posix.json',import.meta.url),'utf8').replaceAll('\r\n','\n');
 const data=JSON.parse(lock),pins=windows?data:data.hosts[host];
 const receipt={schemaVersion:1,status:'PASS',host,lfortranVersion:'0.71.0',binaryenVersion:'133',
   lockSha256:createHash('sha256').update(lock,'utf8').digest('hex'),packageCount:pins.packages.length,binaryenEntries:21,
   compiler:windows?'env/Library/bin/lfortran.exe':'env/bin/lfortran',assembler:'tools/binaryen/binaryen-version_133/bin/wasm-as'+(windows?'.exe':'')};
 for(const key of ['compiler','assembler']){
   const file=join(f.root,receipt[key]);
   mkdirSync(dirname(file),{recursive:true});
   writeFileSync(file,'',{flag:'wx'});
 }
 const receiptPath=join(f.root,'result.json');
 writeFileSync(receiptPath,JSON.stringify(receipt));
 assert.deepEqual(fortranToolsFromReceipt(f.root),{
   compiler:join(f.root,receipt.compiler),assembler:join(f.root,receipt.assembler)});
 for(const invalid of [{status:'FAIL'},{host:'win32/arm64'},{compiler:'../outside.exe'},{lockSha256:'0'.repeat(64)},{packageCount:pins.packages.length+1}]){
   writeFileSync(receiptPath,JSON.stringify({...receipt,...invalid}));
   assert.throws(()=>fortranToolsFromReceipt(f.root),/successful pinned Fortran/);
 }
});
