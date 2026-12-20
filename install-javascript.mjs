// Private experimental installer. Explicit opt-in, no global npm install.
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {lstatSync,realpathSync,readFileSync,writeFileSync,mkdtempSync} from 'node:fs';
import {basename,isAbsolute,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {jcoVersion,selectJco} from './javascript-experimental.mjs';
import {projectToolEnv} from './project-build.mjs';
import {acquireJcoWit,validateJcoWit,witManifestSha256,witSourceSha256} from './jco-wit.mjs';
import {detectNativeHost} from './scripts/install-python-toolchain.mjs';
const pins=new URL('./scripts/official-pins-jco/',import.meta.url);
const lockSha256='bbe5693fc4ab3171adf00411de54d3b6a77b7a0fa69edcacfcabbe01c34ae500';
const entryRelative='node_modules/@bytecodealliance/jco/dist/jco.js';

function checked(path,dir=false){
 if(!isAbsolute(path))throw Error('Expected absolute path');
 const st=lstatSync(path);
 if(st.isSymbolicLink()||!(dir?st.isDirectory():st.isFile()))throw Error('Invalid path: '+path);
 return realpathSync.native(path);
}
export function validateJcoLock(data){
 if(data.lockfileVersion!==3||!data.packages||data.packages['']?.dependencies?.['@bytecodealliance/jco']!==jcoVersion||
    data.packages['node_modules/@bytecodealliance/jco']?.version!==jcoVersion)
  throw Error('Invalid pinned Jco lock');
 const entries=Object.entries(data.packages).filter(([k])=>k);
 if(entries.length!==220)throw Error('Unexpected Jco lock entry count');
 for(const [name,pkg] of entries){
  if(!name.startsWith('node_modules/')||name.split('/').some(x=>x==='..'||x==='.')||pkg.link||pkg.hasInstallScript||
    typeof pkg.resolved!=='string'||!pkg.resolved.startsWith('https://registry.npmjs.org/')||
    !/^sha512-[A-Za-z0-9+/]{86}==$/.test(pkg.integrity||''))
   throw Error('Unknown or unverified npm package: '+name);
 }
 return entries.length;
}
export function installJco(npmCli,outputRoot,{spawn=spawnSync}={}){
 if(!['win32','linux','darwin'].includes(process.platform)||!['x64','arm64'].includes(process.arch))
  throw Error('Unsupported native host');
 if(process.platform!=='win32'&&process.getuid()===0)throw Error('Run as a standard user');
 detectNativeHost();
 const npm=checked(npmCli),parent=checked(outputRoot,true);
 if(basename(npm)!=='npm-cli.js')throw Error('Expected absolute upstream npm-cli.js path');
 const pkg=readFileSync(new URL('package.json',pins),'utf8');
 // Normalize only checkout CRLF to the original npm-generated LF lock.
 const lock=readFileSync(new URL('package-lock.json',pins),'utf8').replaceAll('\r\n','\n');
 const digest=createHash('sha256').update(lock).digest('hex');
 if(digest!==lockSha256)throw Error('Jco lock digest mismatch');
 const count=validateJcoLock(JSON.parse(lock));
 const packageData=JSON.parse(pkg);
 if(packageData.dependencies?.['@bytecodealliance/jco']!==jcoVersion||Object.keys(packageData.dependencies).length!==1)
  throw Error('Jco package manifest mismatch');
 const work=mkdtempSync(join(parent,'jco-install-'));
 const npmrc=join(work,'empty-npmrc'),globalrc=join(work,'empty-global-npmrc'),cache=join(work,'npm-cache');
 for(const p of [npmrc,globalrc])writeFileSync(p,'',{flag:'wx'});
 writeFileSync(join(work,'package.json'),pkg,{flag:'wx'});
 writeFileSync(join(work,'package-lock.json'),lock,{flag:'wx'});
 const env={...projectToolEnv(),TMP:work,TEMP:work,TMPDIR:work,npm_config_update_notifier:'false'};
 const start=Date.now();
 const result=spawn(process.execPath,[npm,'ci','--ignore-scripts','--no-audit','--no-fund',
  '--registry=https://registry.npmjs.org/','--userconfig='+npmrc,'--globalconfig='+globalrc,'--cache='+cache],
  {cwd:work,env,shell:false,encoding:'utf8',timeout:600000,maxBuffer:4*1024*1024});
 writeFileSync(join(work,'install.log'),String(result.stdout||'')+String(result.stderr||''),{flag:'wx'});
 if(result.error||result.signal||result.status!==0)throw Error('npm ci failed; retained log in '+work);
 if(readFileSync(join(work,'package-lock.json'),'utf8').replaceAll('\r\n','\n')!==lock)
  throw Error('npm altered pinned lock; retained install for investigation');
 const entry=checked(join(work,entryRelative));
 selectJco(entry,'quickjs',spawn);
 acquireJcoWit(work,{spawn});
 const receipt={schemaVersion:2,status:'PASS',host:process.platform+'/'+process.arch,
  jcoVersion,nodeVersion:process.version,lockSha256:digest,packageCount:count,
  entry:entryRelative,wit:'wit',witManifestSha256,witSourceSha256,elapsedMs:Date.now()-start,qualification:'install, WIT digest and version probe only'};
 writeFileSync(join(work,'result.json'),JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});
 return {work,receipt};
}
export function jcoToolsFromReceipt(input){
 const work=checked(input,true);
 const receipt=JSON.parse(readFileSync(checked(join(work,'result.json')),'utf8'));
 if(receipt.schemaVersion!==2||receipt.status!=='PASS'||receipt.host!==process.platform+'/'+process.arch||
    receipt.jcoVersion!==jcoVersion||receipt.lockSha256!==lockSha256||receipt.packageCount!==220||
    receipt.entry!==entryRelative||receipt.wit!=='wit'||receipt.witManifestSha256!==witManifestSha256||
    receipt.witSourceSha256!==witSourceSha256)throw Error('Expected successful native pinned Jco + WIT receipt');
 let current=work;
 for(const part of entryRelative.split('/').slice(0,-1))current=checked(join(current,part),true);
 const entry=checked(join(current,'jco.js'));
 const wit=validateJcoWit(checked(join(work,'wit'),true));
 const backend=process.platform==='win32'&&process.arch==='arm64'?'quickjs':'starlingmonkey';
 return {entry,wit,backend};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{
  const [npm,root,...extra]=process.argv.slice(2);
  if(!npm||!root||extra.length)throw Error('Usage: node install-javascript.mjs <absolute npm-cli.js> <existing absolute output directory>');
  const {work,receipt}=installJco(npm,root);
  console.log('Jco installation PASS: '+work);
  console.log(JSON.stringify(receipt));
 }catch(error){console.error(error.message);process.exitCode=1;}
}
