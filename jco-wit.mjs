// Acquire only pinned upstream WASI 0.2.0 definitions, not a Python toolchain.
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync,mkdirSync,lstatSync,readdirSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {projectToolEnv} from './project-build.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
export const witManifestSha256='58097ec2679c664377975a664e898a923e3fece04cf6df3ecbd556a272d2f612';
export const witSourceSha256='36e9e7e44cb5d682e5e39a5316aa44171f43971eefb472f34d19bbeea9f5a73f';
const world=Buffer.from('package wasmup:command;\nworld command { include wasi:cli/command@0.2.0; }\n');
function loadWitPins(){
 const pinText=readFileSync(new URL('./scripts/official-pins-jco/wit.json',import.meta.url),'utf8').replaceAll('\r\n','\n');
 if(hash(pinText)!==witManifestSha256)throw Error('WIT pins changed');
 const pins=JSON.parse(pinText);
 if(pins.source.sha256!==witSourceSha256||Object.keys(pins.files).length!==32)throw Error('WIT pins changed');
 return pins;
}
const flags={shell:false,timeout:120000,maxBuffer:2*1024*1024};
function run(command,args,spawn,work){
 const r=spawn(command,args,{...flags,cwd:work,env:projectToolEnv('PATH','TEMP','TMP','TMPDIR','HOME','USERPROFILE')});
 if(r.error||r.signal||r.status!==0)throw Error(command+': '+(r.error?.message||r.signal||String(r.stderr||'').slice(-1000)||r.status));
 return r.stdout;
}
export function acquireJcoWit(work,{spawn=spawnSync}={}){
 const pins=loadWitPins();
 const archive=join(work,'componentize-py-0.26.0.crate');
 run(process.platform==='win32'?'curl.exe':'curl',['--disable','--fail','--location','--silent','--show-error',
  '--proto','=https','--proto-redir','=https','--max-time','120','--max-filesize','20000000','--output',archive,pins.source.url],spawn,work);
 if(hash(readFileSync(archive))!==witSourceSha256)throw Error('WIT archive digest mismatch');
 const wit=join(work,'wit');mkdirSync(wit);
 writeFileSync(join(wit,'command.wit'),world,{flag:'wx'});
 // tar writes to stdout only; the exact pinned paths and bytes are checked.
 for(const [rel,digest] of Object.entries(pins.files)){
  const data=run('tar',['-xOf',archive,pins.source.prefix+rel],spawn,work);
  if(hash(data)!==digest)throw Error('WIT file digest mismatch: '+rel);
  const path=join(wit,...rel.split('/'));mkdirSync(dirname(path),{recursive:true});writeFileSync(path,data,{flag:'wx'});
 }
 const lic=run('tar',['-xOf',archive,pins.source.licenseEntry],spawn,work);
 if(hash(lic)!==pins.source.licenseSha256)throw Error('WIT source license digest mismatch');
 writeFileSync(join(work,'componentize-py-LICENSE'),lic,{flag:'wx'});
 validateJcoWit(wit);
 return wit;
}
export function validateJcoWit(wit){
 const files={'command.wit':hash(world),...loadWitPins().files};
 let count=0;
 function visit(parent,rel=''){
  const info=lstatSync(parent);
  if(info.isSymbolicLink())throw Error('WIT link rejected');
  if(info.isDirectory()){
   if(rel&&!Object.keys(files).some(n=>n.startsWith(rel+'/')))throw Error('Unrecognized WIT directory: '+rel);
   for(const name of readdirSync(parent))visit(join(parent,name),rel?rel+'/'+name:name);
  }else if(!info.isFile()||!Object.hasOwn(files,rel)||hash(readFileSync(parent))!==files[rel]){
   throw Error('Invalid installed WIT file: '+rel);
  }else count++;
 }
 visit(wit);
 if(count!==Object.keys(files).length)throw Error('Incomplete WIT installation');
 return wit;
}
