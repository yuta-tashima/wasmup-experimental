import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdirSync,mkdtempSync,readFileSync,writeFileSync,realpathSync,rmdirSync,unlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,isAbsolute,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {buildJavaScript,selectJco,stageWit,javascriptSource,jcoVersion} from './javascript-experimental.mjs';
import {main,detect} from './cli.mjs';
import {validateJcoLock,jcoToolsFromReceipt} from './install-javascript.mjs';

test('npm lock pins all registry tarballs and rejects unverified changes',()=>{
 const lock=JSON.parse(readFileSync(new URL('./scripts/official-pins-jco/package-lock.json',import.meta.url),'utf8'));
 assert.equal(validateJcoLock(lock),220);
 for(const patch of [{resolved:'https://example.invalid/tarball'},{integrity:'sha1-test'},{hasInstallScript:true},{link:true}]){
  const bad=structuredClone(lock);
  Object.assign(bad.packages['node_modules/@bytecodealliance/jco'],patch);
  assert.throws(()=>validateJcoLock(bad),/unverified/);
 }
});
test('explicit Jco selection preserves legacy extensions and fails closed',()=>{
 assert.equal(javascriptSource('main.ts'),true);
 assert.equal(javascriptSource('main.js'),true);
 assert.equal(javascriptSource('main.py'),false);
 assert.equal(detect('main.go').compiler,'tinygo');
 assert.equal(detect('main.ts'),null);
 assert.equal(main(['--js-backend','quickjs','doctor']),2);
 assert.equal(main(['--jco-cli','relative.js','--as-root','other','doctor']),2);
 assert.throws(()=>selectJco('relative.js','quickjs'),/absolute/);
 assert.throws(()=>selectJco(process.execPath,'wrong'),/backend/);
 assert.throws(()=>selectJco(process.execPath,'quickjs',()=>({status:0,stdout:'0.0.0'})),/Expected upstream/);
 const tool=selectJco(process.execPath,'quickjs',(cmd,args,opts)=>{
  assert.equal(cmd,process.execPath);
  assert.equal(args[1],'--version');
  assert.equal(opts.shell,false);
  return {status:0,stdout:jcoVersion+'\n'};
 });
 assert.equal(tool.backend,'quickjs');
});

test('WIT is staged, compiler cannot overwrite original WIT through its provided path, module header rejected',t=>{
 const root=mkdtempSync(join(realpathSync.native(tmpdir()),'wasmup-jco-unit-'));
 const workspace=join(root,'workspace'),wit=join(root,'source-wit'),deps=join(wit,'deps');
 for(const d of [workspace,wit,deps])mkdirSync(d);
 const source=join(root,'main.ts'),original=join(wit,'main.wit'),dep=join(deps,'dep.wit');
 writeFileSync(source,'export function answer(): number {return 42;}');
 writeFileSync(original,'package test:unit; world unit {}');
 writeFileSync(dep,'package test:dep;');
 const dirs=[],files=[source,original,dep];
 t.after(()=>{
  for(const f of files.reverse())unlinkSync(f);
  for(const d of dirs.reverse())rmdirSync(d);
  for(const d of [deps,wit,workspace,root])rmdirSync(d);
 });
 const tool={entry:process.execPath,backend:'quickjs'};
 function mock(header){
  return (cmd,args,opts)=>{
   assert.equal(cmd,process.execPath);
   assert.equal(opts.shell,false);
   assert.equal(args[1],'componentize');
   assert.equal(args[2],source);
   const staged=args[args.indexOf('-w')+1];
   const out=args[args.indexOf('-o')+1];
   assert.notEqual(staged,wit);
   assert.ok(staged.startsWith(dirname(out)));
   assert.equal(readFileSync(join(staged,'deps','dep.wit'),'utf8'),'package test:dep;');
   assert.ok(args.includes('quickjs'));
   assert.ok(!args.includes('--disable'));
   writeFileSync(join(staged,'main.wit'),'changed by compiler');
   writeFileSync(out,header);
   dirs.push(dirname(out),staged,join(staged,'deps'));
   files.push(out,join(staged,'main.wit'),join(staged,'deps','dep.wit'));
   return {status:0};
  };
 }
 const out=buildJavaScript(source,{root},tool,wit,{spawn:mock(Buffer.from([0,97,115,109,13,0,1,0]))});
 assert.ok(out.endsWith('program.wasm'));
 assert.equal(readFileSync(original,'utf8'),'package test:unit; world unit {}');
 assert.throws(()=>buildJavaScript(source,{root},tool,wit,{spawn:mock(Buffer.from([0,97,115,109,1,0,0,0]))}),/WebAssembly component/);
 assert.equal(readFileSync(original,'utf8'),'package test:unit; world unit {}');
});

const here=dirname(fileURLToPath(import.meta.url));
const jco=process.env.WASMUP_JCO_CLI,wit=process.env.WASMUP_JCO_WIT,common=process.env.WASMUP_JCO_COMMON_ROOT;
const enabled=[jco,wit,common].every(v=>v&&isAbsolute(v));
const invoke=(name,backend,args=[],input='')=>spawnSync(process.execPath,[
 join(here,'cli.mjs'),'--toolchain-root',common,'--jco-cli',jco,'--js-wit',wit,
 '--js-backend',backend,'run',join(here,'research','javascript',name),'--',...args
],{cwd:here,shell:false,input,encoding:'utf8',timeout:200000,maxBuffer:2*1024*1024});
test('native Jco QuickJS JS and TS command argv/stdin/stdout/stderr',{skip:!enabled,timeout:240000},()=>{
 for(const name of ['direct-cli.js','direct-cli.ts']){
  const r=invoke(name,'quickjs',['alpha','two words'],'stdin=ok\n');
  assert.equal(r.status,0,r.stderr);
  assert.match(r.stdout,/args=\["alpha","two words"\]\r?\nstdin=ok/);
  assert.match(r.stderr,/stderr=ok/);
 }
});
test('native Jco QuickJS local TypeScript module and controlled failure',{skip:!enabled,timeout:240000},()=>{
 const module=invoke('module-cli.ts','quickjs');
 assert.equal(module.status,0,module.stderr);
 assert.match(module.stdout,/42$/);
 const exit=invoke('exit-cli.ts','quickjs');
 assert.equal(exit.status,1,exit.stderr);
});
test('native Jco StarlingMonkey ordinary console',{skip:!enabled||process.platform==='win32'&&process.arch==='arm64',timeout:240000},()=>{
 const r=invoke('console-cli.js','starlingmonkey');
 assert.equal(r.status,0,r.stderr);
 assert.match(r.stdout,/ordinary console JS/);
});

const setupRun=process.env.WASMUP_JCO_SETUP_RUN,selection=process.env.WASMUP_JCO_SETUP_SELECTION;
test('native Easy Setup selects Jco receipt and default WIT for both languages',{skip:![setupRun,selection].every(v=>v&&isAbsolute(v)),timeout:240000},()=>{
 const tools=jcoToolsFromReceipt(setupRun);
 for(const [lang,ext] of [['javascript','js'],['typescript','ts']]){
  const quick=tools.backend==='quickjs';
  const fixture=join(here,'research','javascript',(quick?'hello-wasi.':'console-cli.')+ext);
  const r=spawnSync(process.execPath,[join(here,'setup.mjs'),'--selection-file',selection,'--with',lang,setupRun,'run',fixture,'--','two words'],{cwd:here,encoding:'utf8',shell:false,timeout:200000});
  assert.equal(r.status,0,r.stderr);
  assert.match(r.stdout,quick?/42/:lang==='typescript'?/ordinary console TS 42/:/ordinary console JS/);
 }
 assert.equal(jcoToolsFromReceipt(setupRun).wit,tools.wit);
});
