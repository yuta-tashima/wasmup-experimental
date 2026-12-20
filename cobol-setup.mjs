import {sandboxToolchain} from './sandbox-toolchain.mjs';
import {privateDirectory} from './easy-setup-host.mjs';
import {spawnSync} from 'node:child_process';
import {readFileSync,readdirSync,existsSync,realpathSync,lstatSync,mkdirSync,writeFileSync} from 'node:fs';
import {join,resolve,relative,dirname,isAbsolute} from 'node:path';
export function ensureCobolSandbox(sandbox){
 // Match Easy Setup's private directory contract; never fix permissions silently.
 if(!lstatSync(sandbox,{throwIfNoEntry:false})) mkdirSync(sandbox,{mode:0o700});
 privateDirectory(sandbox);
}
export function cobolSetup(args,root){
  const win=process.platform==='win32';
 if(!(win&&process.arch==='x64'||['linux','darwin'].includes(process.platform)&&['x64','arm64'].includes(process.arch)))throw Error('Unsupported COBOL host');
 const host=win?'windows-x64':process.platform+'-'+process.arch;
 const prefix=win?'c-hello-':process.platform==='linux'?'linux-c-hello-':'macos-c-hello-';
 const sandbox=join(root,'.sandbox');
 function invoke(command,argv,env=process.env){
  const r=spawnSync(command,argv,{cwd:root,env,stdio:'inherit',shell:false});
  if(r.error||r.status!==0) throw Error('COBOL setup step failed: '+(r.error?.message??r.status));
 }
 function common(){
  for(const name of readdirSync(sandbox).filter(n=>n.startsWith(prefix)).sort()){
   try{return sandboxToolchain(join(sandbox,name),{requireCpp:true});}catch{}
  }
  invoke(process.execPath,[join(root,'setup.mjs'),'--install-c-cpp']);
  for(const name of readdirSync(sandbox).filter(n=>n.startsWith(prefix)).sort()){
   try{return sandboxToolchain(join(sandbox,name),{requireCpp:true});}catch{}
  }
  throw Error('No verified common toolchain');
 }
 function commonEnv(t){return {WASMUP_COBOL_SDK:t.sdkRoot,WASMUP_COBOL_RUNTIME:join(t.runtimeRoot,win?'wasmtime.exe':'wasmtime')};}

 if(args[0]==='--install-language'){
  if(args.length!==2) throw Error('Usage: setup.mjs --install-language cobol');
  ensureCobolSandbox(sandbox);
  const shared=common();
  function fresh(prefix,command,argv,env=process.env){
   const before=new Set(readdirSync(sandbox));
   invoke(command,argv,env);
   const dirs=readdirSync(sandbox).filter(n=>n.startsWith(prefix)&&!before.has(n));
   if(dirs.length!==1) throw Error('Expected exactly one fresh '+prefix+' directory');
   const path=join(sandbox,dirs[0]);
   if(!existsSync(join(path,'receipt.json'))) throw Error('Missing successful receipt');
   return path;
  }
  const cache=fresh('cobol-source-cache.',process.execPath,[join(root,'scripts/fetch-cobol-sources.mjs')]);
    if(!win){
   const work=fresh('cobol-install.','/bin/bash',[join(root,'research/cobol/install-from-cache.sh')],{...process.env,WASMUP_NODE:process.execPath,WASMUP_COBOL_CACHE:cache,WASMUP_COBOL_PROBE_HOST:host,...commonEnv(shared)});
   const file=join(work,'selection-common.json');
   invoke(process.execPath,[join(root,'cli.mjs'),'run',join(root,'research/cobol/hello.cob')],{...process.env,WASMUP_COBOL_WORK:work,WASMUP_COBOL_BASH:'/bin/bash',...commonEnv(shared)});
   writeFileSync(file,JSON.stringify({schemaVersion:1,host,work:'.',common:relative(work,shared.root)},null,2),{flag:'wx'});
   console.log('COBOL selection: '+relative(root,file));
   return 0;
  }
  const msys=fresh('cobol-msys.',process.execPath,[join(root,'scripts/prepare-cobol-msys.mjs')]);
  const bash=join(msys,'msys64','usr','bin','bash.exe');
  const work=fresh('cobol-install.',bash,['-lc','exec bash "$0"',join(root,'research/cobol/install-from-cache.sh')],{...process.env,MSYSTEM:'UCRT64',CHERE_INVOKING:'1',LANG:'C',WASMUP_NODE:process.execPath,WASMUP_COBOL_CACHE:cache,...commonEnv(shared)});
  return cobolSetup(['--select-cobol',work,msys,shared.root],root);
 }

 if(args[0]==='--with'){
  const [,,file,action,...rest]=args;
  if(!file||!['build','run'].includes(action)||!rest.length) throw Error('Usage: setup.mjs --with cobol <selection.json> build/run <sources>');
  const base=dirname(resolve(file)), receipt=JSON.parse(readFileSync(resolve(file),'utf8'));
  if(receipt.schemaVersion!==1||receipt.host!==host||(!win&&!receipt.common)) throw Error('Invalid COBOL selection');
  privateDirectory(sandbox);
  function local(value){
   if(typeof value!=='string'||isAbsolute(value)) throw Error('Expected relative path');
   const p=realpathSync(resolve(base,value)), rel=relative(realpathSync(sandbox),p);
   if(isAbsolute(rel)||rel.split(/[\\/]/)[0]==='..') throw Error('Path outside sandbox');
   return p;
  }
  const work=local(receipt.work), bash=win?local(receipt.bash):'/bin/bash';
  const built=JSON.parse(readFileSync(join(work,'receipt.json'),'utf8'));
  if(built.host!==host||built.verified!==true||built.gnucobol!=='3.2'||built.runtime!=='v6') throw Error('Unverified COBOL installation');
  const r=spawnSync(process.execPath,[join(root,'cli.mjs'),action,...rest],{cwd:root,stdio:'inherit',shell:false,env:{...process.env,WASMUP_COBOL_WORK:work,WASMUP_COBOL_BASH:bash,...(receipt.common?commonEnv(sandboxToolchain(local(receipt.common),{requireCpp:true})): {})}});
  if(r.error) throw r.error;
  return r.status??1;
 }
 if(!win)throw Error('Use --install-language cobol on POSIX'); if(args[0]!=='--select-cobol'||![3,4].includes(args.length)) throw Error('Usage: setup.mjs --select-cobol <verified-build-directory> <prepared-msys-directory>');
 const work=realpathSync(resolve(args[1])), msys=realpathSync(resolve(args[2]));
 for(const p of [work,msys]){const rel=relative(realpathSync(sandbox),p);if(isAbsolute(rel)||rel.split(/[\\/]/)[0]==='..')throw Error('Path outside sandbox');}
 const built=JSON.parse(readFileSync(join(work,'receipt.json'),'utf8'));
 const prepared=JSON.parse(readFileSync(join(msys,'receipt.json'),'utf8'));
 if(built.host!==host||built.verified!==true||built.gnucobol!=='3.2'||built.runtime!=='v6'||prepared.host!=='windows-x64'||prepared.baseSha256!=='141780c768fa7eaa8c31a50edd48cbcf3190380248423379694d7c0a445dba43')throw Error('Invalid installation receipts');
 const shared=args[3]?sandboxToolchain(resolve(args[3]),{requireCpp:true}):null;
 const bash=join(msys,'msys64','usr','bin','bash.exe');
 invoke(process.execPath,[join(root,'cli.mjs'),'run',join(root,'research/cobol/hello.cob')],{...process.env,WASMUP_COBOL_WORK:work,WASMUP_COBOL_BASH:bash,...(shared?commonEnv(shared):{})});
 const file=join(work,shared?'selection-common.json':'selection.json');
 writeFileSync(file,JSON.stringify({schemaVersion:1,host:'windows-x64',work:'.',...(shared?{common:relative(work,shared.root).split(String.fromCharCode(92)).join('/')}:{}),bash:relative(work,bash).split('\\').join('/')},null,2),{flag:'wx'});
 console.log('COBOL selection: '+relative(root,file));
 return 0;
}
