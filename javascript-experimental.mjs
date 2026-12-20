// Experimental explicit Jco selection. No implicit .ts dispatch (AssemblyScript is separate).
import {spawnSync} from 'node:child_process';
import {lstatSync,realpathSync,readFileSync,mkdtempSync,mkdirSync,readdirSync,writeFileSync} from 'node:fs';
import {basename,dirname,extname,isAbsolute,join,relative,resolve} from 'node:path';
import {projectToolEnv,projectWorkspace} from './project-build.mjs';

export const jcoVersion='1.44.0';
const backends=new Set(['starlingmonkey','quickjs']);
const componentHeader=Buffer.from([0,97,115,109,13,0,1,0]);
const witLimits={files:256,bytes:2*1024*1024,entries:1024,depth:12};
export function javascriptSource(input){
 return typeof input==='string'&&['.js','.ts'].includes(extname(input).toLowerCase());
}
function info(path){
 const st=lstatSync(path);
 if(st.isSymbolicLink())throw Error('Symbolic links are not accepted: '+path);
 return st;
}
function regular(path){
 if(!info(path).isFile())throw Error('Expected a regular file: '+path);
 return realpathSync.native(path);
}
function absolute(path,label){
 if(typeof path!=='string'||!isAbsolute(path))throw Error(label+' must be absolute');
 return path;
}
export function selectJco(path,backend='starlingmonkey',spawn=spawnSync){
 if(!backends.has(backend))throw Error('Expected starlingmonkey or quickjs backend');
 if(!['win32','linux','darwin'].includes(process.platform)||!['x64','arm64'].includes(process.arch))
  throw Error('Unsupported native host');
 if(backend==='starlingmonkey'&&process.platform==='win32'&&process.arch==='arm64')
  throw Error('Native Wizer package unavailable on Windows ARM64');
 const entry=regular(absolute(path,'Jco CLI'));
 const result=spawn(process.execPath,[entry,'--version'],{encoding:'utf8',shell:false,timeout:15000,maxBuffer:128*1024,env:projectToolEnv()});
 if(result.error||result.signal||result.status!==0||String(result.stdout||'').trim()!==jcoVersion)
  throw Error('Expected upstream Jco '+jcoVersion);
 return {entry,backend,version:jcoVersion};
}
// Jco may modify its input WIT when it discovers bundled Node builtins.
// Never give it the user's original WIT. Copy only regular .wit files.
export function stageWit(path,work){
 const src=absolute(path,'WIT path'),root=join(work,'wit');
 if(info(src).isDirectory()){
  const rel=relative(realpathSync.native(src),realpathSync.native(work));
  if(!rel||(!isAbsolute(rel)&&rel.split(/[\\/]/)[0]!=='..'))throw Error('WIT directory cannot contain the build workspace');
 }
 let files=0,bytes=0,entries=0;
 function visit(from,to,depth){
  if(++entries>witLimits.entries||depth>witLimits.depth)throw Error('WIT tree too large');
  const st=info(from);
  if(st.isDirectory()){
   mkdirSync(to);
   for(const name of readdirSync(from))visit(join(from,name),join(to,name),depth+1);
  }else if(st.isFile()){
   if(extname(from).toLowerCase()!=='.wit')return;
   if(++files>witLimits.files||(bytes+=st.size)>witLimits.bytes)throw Error('WIT tree too large');
   writeFileSync(to,readFileSync(from),{flag:'wx'});
  }else throw Error('Unsupported WIT entry: '+from);
 }
 if(info(src).isFile()){
  if(extname(src).toLowerCase()!=='.wit')throw Error('Expected a .wit file or directory');
  mkdirSync(root);
  const file=join(root,basename(src));visit(src,file,0);return file;
 }
 visit(src,root,0);
 if(!files)throw Error('No WIT files found');
 return root;
}
export function buildJavaScript(input,selected,tool,wit,{spawn=spawnSync}={}){
 if(!javascriptSource(input))throw Error('Expected .js or .ts source');
 const source=regular(resolve(input));
 if(!backends.has(tool.backend))throw Error('Unsupported Jco backend');
 const work=mkdtempSync(join(projectWorkspace(selected),'jco-component-'));
 const staged=stageWit(wit,work);
 const out=join(work,'program.wasm');
 const flags=tool.backend==='starlingmonkey'?['--disable','http','fetch-event']:[];
 const result=spawn(process.execPath,[tool.entry,'componentize',source,'-w',staged,'-o',out,'--backend',tool.backend,
  '--cwd',dirname(source),...flags],{
  cwd:work,env:{...projectToolEnv(),TMP:work,TEMP:work,TMPDIR:work},encoding:'utf8',shell:false,
  timeout:180000,maxBuffer:4*1024*1024,
 });
 if(result.error||result.signal||result.status!==0)
  throw Error('Jco componentize failed: '+(result.error?.message||result.signal||result.status)+' '+String(result.stderr||'').slice(-4096));
 if(!info(out).isFile()||info(out).size<8||info(out).size>128*1024*1024||
    !readFileSync(out).subarray(0,8).equals(componentHeader))
  throw Error('Jco did not produce a WebAssembly component');
 return out;
}
