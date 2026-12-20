// Experimental, single-file Fortran -> upstream WAT -> WASI Preview 1.
// The direct binary backend is intentionally not used (Windows text-mode issue).
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {lstatSync,mkdtempSync,readFileSync,realpathSync,writeFileSync} from 'node:fs';
import {extname,isAbsolute,join,relative,resolve} from 'node:path';
import {projectToolEnv,projectWorkspace} from './project-build.mjs';
import {fortranInstallerHost} from './language-selection.mjs';

export const fortranVersion='0.71.0';
export const fortranAssemblerVersion='133';
const maxBytes=16*1024*1024;
const importsAllowed=['wasi_snapshot_preview1.fd_write','wasi_snapshot_preview1.proc_exit'];
export function fortranSource(input){
  return typeof input==='string' && ['.f','.f90'].includes(extname(input));
}
function plainFile(path){
  const info=lstatSync(path,{throwIfNoEntry:false});
  if(!info?.isFile()||info.isSymbolicLink()) throw Error('Expected regular file: '+path);
  return realpathSync.native(path);
}
function plainDirectory(path){
  const info=lstatSync(path,{throwIfNoEntry:false});
  if(!info?.isDirectory()||info.isSymbolicLink()) throw Error('Expected regular directory: '+path);
  return realpathSync.native(path);
}
export function fortranToolsFromReceipt(input){
  if(!fortranInstallerHost()) throw Error('No native Fortran installer for this host');
  const host=process.platform+'/'+process.arch,windows=process.platform==='win32';
  const run=plainDirectory(resolve(input));
  const receipt=JSON.parse(readFileSync(plainFile(join(run,'result.json')),'utf8'));
  const lock=readFileSync(new URL(windows?'./scripts/official-pins-fortran-win-x64.json':'./scripts/official-pins-fortran-posix.json',import.meta.url),'utf8').replaceAll('\r\n','\n');
  const digest=createHash('sha256').update(lock,'utf8').digest('hex');
  const data=JSON.parse(lock),pins=windows?data:data.hosts[host];
  const compiler=windows?'env/Library/bin/lfortran.exe':'env/bin/lfortran';
  const assembler='tools/binaryen/binaryen-version_133/bin/wasm-as'+(windows?'.exe':'');
  if(!pins||pins.host!==host||receipt.schemaVersion!==1||receipt.status!=='PASS'||receipt.host!==host||
      receipt.lfortranVersion!==fortranVersion||receipt.binaryenVersion!==fortranAssemblerVersion||
      receipt.lockSha256!==digest||receipt.packageCount!==pins.packages.length||
      !Number.isSafeInteger(receipt.binaryenEntries)||receipt.binaryenEntries<1||
      receipt.compiler!==compiler||receipt.assembler!==assembler)
    throw Error('Expected a successful pinned Fortran installer receipt');
  function checked(name){
    const parts=name.split('/');
    let dir=run;
    for(const part of parts.slice(0,-1))dir=plainDirectory(join(dir,part));
    const file=plainFile(join(dir,parts.at(-1)));
    const rel=relative(run,file);
    if(isAbsolute(rel)||rel.split(/[\\/]/)[0]==='..')throw Error('Fortran executable escaped installer run');
    return file;
  }
  return {compiler:checked(compiler),assembler:checked(assembler)};
}
function toolPath(path){
  if(typeof path!=='string'||!isAbsolute(path)) throw Error('Fortran tool paths must be absolute');
  return plainFile(path);
}
function probe(file,args,spawn){
  const r=spawn(file,args,{encoding:'utf8',env:projectToolEnv(),shell:false,timeout:15000,maxBuffer:128*1024});
  if(r.error||r.signal||r.status!==0) throw Error('Selected tool version probe failed: '+file);
  return r.stdout||'';
}
export function selectFortran(compiler,assembler,spawn=spawnSync){
  const arch=process.arch;
  if(!['win32','linux','darwin'].includes(process.platform)||!['x64','arm64'].includes(arch)||
      (process.platform==='win32'&&arch==='arm64')) throw Error('No native Fortran qualification candidate for this host');
  const lfortran=toolPath(compiler),wasmAs=toolPath(assembler);
  const v=probe(lfortran,['--version'],spawn);
  if(!new RegExp('^LFortran version: '+fortranVersion.replaceAll('.','\\.')+'$','m').test(v.replaceAll('\r','')))
    throw Error('Expected upstream LFortran '+fortranVersion);
  const target=/^Default target: ([^\r\n]+)$/m.exec(v.replaceAll('\r',''))?.[1]||'';
  if(!(arch==='x64'?/^x86_64-/:/^(?:aarch64|arm64)-/).test(target))
    throw Error('LFortran default target architecture differs from native Node host');
  const a=probe(wasmAs,['--version'],spawn);
  if(!new RegExp('^wasm-as version '+fortranAssemblerVersion+'(?:\\s|$)').test(a))
    throw Error('Expected upstream Binaryen wasm-as '+fortranAssemblerVersion);
  return {compiler:lfortran,assembler:wasmAs,version:fortranVersion,assemblerVersion:fortranAssemblerVersion};
}
function success(result,label){
  if(result.error) throw Error(label+': '+result.error.message);
  if(result.signal||result.status!==0) {
    const detail=String(result.stderr||'').trim().slice(0,4096);
    throw Error(label+' failed (exit '+(result.status??result.signal??'unknown')+')'+(detail?'\n'+detail:''));
  }
}
export function validateFortranModule(bytes){
  if(!Buffer.isBuffer(bytes)||bytes.length>maxBytes||!WebAssembly.validate(bytes))
    throw Error('Fortran assembler did not produce a valid WebAssembly module');
  const module=new WebAssembly.Module(bytes);
  const imports=WebAssembly.Module.imports(module);
  if(imports.some(x=>x.kind!=='function'||!importsAllowed.includes(x.module+'.'+x.name))||
      new Set(imports.map(x=>x.module+'.'+x.name)).size!==imports.length)
    throw Error('Unexpected Fortran WASI imports');
  if(!WebAssembly.Module.exports(module).some(x=>x.name==='_start'&&x.kind==='function'))
    throw Error('Fortran output does not export a WASI command entry point');
  return module;
}
export function buildFortran(input,selected,tool,{spawn=spawnSync}={}){
  if(!fortranSource(input)) throw Error('Expected a lowercase .f or .f90 Fortran source file');
  const source=plainFile(resolve(input));
  const work=mkdtempSync(join(projectWorkspace(selected),'fortran-wat-'));
  const wat=join(work,'program.wat'),out=join(work,'program.wasm');
  const env={...projectToolEnv(),TMP:work,TEMP:work,TMPDIR:work};
  const opts={cwd:work,env,shell:false,timeout:60000,maxBuffer:maxBytes};
  const result=spawn(tool.compiler,['--show-wat',...(extname(source)==='.f'?['--fixed-form']:[]),source],opts);
  success(result,'LFortran WAT generation');
  if(!Buffer.isBuffer(result.stdout)||result.stdout.length>maxBytes||
      !result.stdout.toString('utf8').trimStart().startsWith('(module'))
    throw Error('Expected bounded WebAssembly text output from LFortran');
  writeFileSync(wat,result.stdout,{flag:'wx'});
  const assembled=spawn(tool.assembler,[wat,'-o',out],opts);
  success(assembled,'Binaryen assembly');
  const info=lstatSync(out,{throwIfNoEntry:false});
  if(!info?.isFile()||info.isSymbolicLink()||info.size>maxBytes) throw Error('Expected regular bounded Fortran output');
  validateFortranModule(readFileSync(out));
  return out;
}
