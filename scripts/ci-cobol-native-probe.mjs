import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { sandboxToolchain } from '../sandbox-toolchain.mjs';
const host=process.platform+'-'+process.arch;
if(host!==process.env.EXPECTED_HOST || !['linux-x64','linux-arm64','darwin-x64','darwin-arm64','win32-arm64'].includes(host)) throw Error('native host mismatch');
const win=process.platform==='win32';
const root=resolve('.');
const sandbox=join(root,'.sandbox');
if(existsSync(sandbox)) throw Error('Expected fresh native runner checkout');
function run(exe,args,env=process.env,capture=false){
 const r=spawnSync(exe,args,{cwd:root,env,stdio:capture?['ignore','pipe','inherit']:'inherit',encoding:'utf8',shell:false});
 if(r.error||r.status!==0)throw Error(exe+' failed: '+(r.error?.message??r.status));
 return r.stdout;
}
function one(prefix){const found=readdirSync(sandbox).filter(n=>n.startsWith(prefix));if(found.length!==1)throw Error('Expected one '+prefix);return join(sandbox,found[0]);}
function arm64PE(path,strict=true){
 const b=readFileSync(path);
 if(b.length<64||b.toString('ascii',0,2)!=='MZ')throw Error('Not a PE executable: '+path);
 const off=b.readUInt32LE(60);
 if(off+6>b.length||b.readUInt32LE(off)!==0x4550)throw Error('Invalid PE signature: '+path);
 const machine=b.readUInt16LE(off+4);
 console.log('PE_MACHINE 0x'+machine.toString(16).padStart(4,'0')+' '+path);
 if(machine!==0xaa64 && strict)throw Error('Not ARM64 PE: '+path);
 return machine===0xaa64;
}
if(win){run('powershell.exe',['-NoProfile','-File','install.ps1','-Install']);}
else {run('python3',['-B',process.platform==='linux'?'install-linux.py':'install-macos.py','--install']);}
const tools=sandboxToolchain(one(win?'c-hello-':process.platform==='linux'?'linux-c-hello-':'macos-c-hello-'),{requireCpp:true});
const sdk=tools.sdkRoot,runtime=join(tools.runtimeRoot,win?'wasmtime.exe':'wasmtime');
let upstreamNative=true;
if(win){
 for(const tool of ['clang.exe','clang++.exe','llvm-ar.exe','llvm-ranlib.exe','llvm-nm.exe']){
  if(!arm64PE(join(sdk,'bin',tool),false))upstreamNative=false;
 }
 if(!arm64PE(runtime,false))upstreamNative=false;
 if(!upstreamNative)console.warn('DIAGNOSTIC ONLY: non-ARM64 or hybrid PE upstream tool; no native qualification will be awarded');
}
run(process.execPath,['scripts/fetch-cobol-sources.mjs']);
const cache=one('cobol-source-cache.');
let bash='bash';
const env={...process.env,WASMUP_NODE:process.execPath,WASMUP_COBOL_SDK:sdk,WASMUP_COBOL_RUNTIME:runtime,WASMUP_COBOL_CACHE:cache,WASMUP_COBOL_PROBE_HOST:host,WASMUP_COBOL_HOST_CC:win?'clang':'gcc'};
if(win){
 run(process.execPath,['scripts/prepare-cobol-msys.mjs']);
 const msys=one('cobol-msys.');
 bash=join(msys,'msys64','usr','bin','bash.exe');
 env.MSYSTEM='CLANGARM64';env.CHERE_INVOKING='1';env.LANG='C';
 arm64PE(join(msys,'msys64','clangarm64','bin','clang.exe'));
}
function shell(script,args=[],capture=false){
 return run(bash,win?['-lc','exec bash "$0" "$@"',script,...args]:[script,...args],env,capture);
}
try { shell('research/cobol/install-from-cache.sh'); } catch(error) {
 for(const name of readdirSync(sandbox).filter(n=>n.startsWith('cobol-install.'))){
  for(const stage of ['host-build','gmp-build-v2','ltdl-build','libcob-wasi-build-v6']){
   for(const log of ['configure.log','make.log','install.log']){
    const path=join(sandbox,name,stage,log);
    if(existsSync(path))console.error(stage+'/'+log+' (tail):\n'+readFileSync(path,'utf8').split(/\r?\n/).slice(-30).join('\n'));
   }
  }
 }
 throw error;
}
const work=one('cobol-install.');
env.WASMUP_COBOL_WORK=work;
if(win){arm64PE(join(work,'host-prefix','bin','cobc.exe'));arm64PE(join(work,'host-build','hello.exe'));}
else{
 const cpu=process.arch==='arm64'?0x0100000c:0x01000007;
 for(const path of [join(work,'host-prefix','bin','cobc'),join(work,'host-build','hello')]){
  const b=readFileSync(path);
  if(process.platform==='linux'){
   if(b.readUInt32BE(0)!==0x7f454c46||b[4]!==2||b[5]!==1||b.readUInt16LE(18)!==(process.arch==='arm64'?183:62))throw Error('Unexpected ELF architecture: '+path);
  }else if(b.readUInt32LE(0)!==0xfeedfacf||b.readUInt32LE(4)!==cpu)throw Error('Unexpected Mach-O architecture: '+path);
  console.log('NATIVE_EXECUTABLE_OK '+path);
 }
}
const cases=[
 ['0042','dynamic-arg-main','dynamic-arg-sub'],
 ['0042\nRETURN OK','dynamic-value-main','dynamic-value-sub'],
 ['0001\n0002\n0001','cancel-state'],
 ['3703.69','decimal']
];
for(const [expected,...sources] of cases){
 const wasm=join(work,sources[0]+'.wasm');
 shell('research/cobol/build-linked.sh',[wasm,...sources.map(s=>'research/cobol/'+s+'.cob')]);
 const actual=run(runtime,['run',wasm],env,true).trim().replace(/\r/g,'');
 if(actual!==expected)throw Error('Unexpected output: '+actual);
 console.log('COBOL_PROBE_CASE_PASS '+sources.join(' '));
}
if(!upstreamNative){console.log('COBOL_DIAGNOSTIC_BUILD_PASS_BUT_UPSTREAM_NATIVE_UNQUALIFIED '+host);throw Error('Upstream machine type not qualified');}
console.log('COBOL_NATIVE_PORTABILITY_PASS '+host);
