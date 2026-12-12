import { spawnSync } from 'node:child_process';
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep, delimiter } from 'node:path';
import { isPortableArtifactName, literalProjectPathParts, parseProjectManifest, projectToolEnv, projectWorkspace } from './project-build.mjs';
import { ordinaryPath } from './assemblyscript-single-file.mjs';

export const javaManifestName='wasmup-java.json';
const keys=new Set(['version','name','sources','mainClass','dependencies']);
const className=/^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*$/;
const suffix=process.platform==='win32'?'.exe':'';
const outside=(root,target)=>{const r=relative(root,target);return r==='..'||r.startsWith('..'+sep)||isAbsolute(r);};
function file(root,value,ext,label){
 const parts=literalProjectPathParts(value,label);
 const p=join(root,...parts);
 if(extname(p)!==ext||p.includes(delimiter)||outside(root,p))throw Error(label+' must name a local '+ext+' file');
 ordinaryPath(p);
 return p;
}
function files(root,values,ext,label,required){
 if(!Array.isArray(values)||(required&&!values.length))throw Error(label+' must be '+(required?'a nonempty':'an')+' array');
 const seen=new Set();
 return values.map((v,i)=>{
  const p=file(root,v,ext,label+'['+i+']');
  const info=lstatSync(p,{bigint:true}),id=info.ino?info.dev+':'+info.ino:p;
  if(seen.has(id))throw Error('Duplicate '+label+': '+v);seen.add(id);return p;
 });
}
export function readJavaProject(input){
 const p=resolve(input);
 if(basename(p)!==javaManifestName)throw Error('Expected '+javaManifestName);
 ordinaryPath(p);
 const root=dirname(p),data=parseProjectManifest(new TextDecoder('utf-8',{fatal:true}).decode(readFileSync(p)),keys);
 if(data.version!==1||!isPortableArtifactName(data.name)||typeof data.mainClass!=='string'||!className.test(data.mainClass))throw Error('Expected version 1, portable name and mainClass');
 return {root,name:data.name,mainClass:data.mainClass,sources:files(root,data.sources,'.java','sources',true),dependencies:files(root,data.dependencies===undefined?[]:data.dependencies,'.jar','dependencies',false)};
}
export function readJavaSource(input){
 const p=resolve(input),name=basename(p,'.java');
 ordinaryPath(p);
 if(extname(p)!=='.java'||!isPortableArtifactName(name)||!className.test(name)||name.includes('.')||p.includes(delimiter))throw Error('Single Java source must have an ASCII unqualified class name matching its filename');
 return {root:dirname(p),name,mainClass:name,sources:[p],dependencies:[]};
}
function absolute(value,label,dir=false){
 if(typeof value!=='string'||!isAbsolute(value)||resolve(value)!==value)throw Error(label+' must be an absolute local '+(dir?'directory':'file'));
 ordinaryPath(value,dir);return value;
}
export function javaTools(env=process.env){
 const root=absolute(env.WASMUP_JAVA_COMPILER_ROOT,'WASMUP_JAVA_COMPILER_ROOT',true);
 const jdk=absolute(env.WASMUP_JAVA_HOME,'WASMUP_JAVA_HOME',true);
 const bin=join(jdk,'bin');ordinaryPath(bin,true);
 const java=absolute(join(bin,'java'+suffix),'java'),javac=absolute(join(bin,'javac'+suffix),'javac');
 const compiler=absolute(join(root,'compiler-v19.mjs'),'V19 compiler');
 const assembler=absolute(env.WASMUP_WASM_AS,'WASMUP_WASM_AS');
 return {root,bin,java,javac,compiler,assembler};
}
function checked(spawn,tool,args,options,label){
 const r=spawn(tool,args,{...options,encoding:'utf8',shell:false,timeout:120000,maxBuffer:64*1024*1024});
 if(r.error)throw r.error;
 if(r.status!==0)throw Error(label+' failed: '+(r.stderr||r.stdout||r.signal||r.status));
 return r;
}
export function buildJavaProject(project,selected,tools,spawn=spawnSync){
 const workspace=projectWorkspace(selected);
 ordinaryPath(workspace,true);
 if(!outside(project.root,workspace))throw Error('Selected build workspace must be outside the Java source project');
 const build=mkdtempSync(join(workspace,'project-java-'));
 const classes=join(build,'classes'),empty=join(build,'empty');mkdirSync(classes);mkdirSync(empty);
 const env={...projectToolEnv(),PATH:tools.bin,TEMP:build,TMP:build,TMPDIR:build};
 const options={cwd:build,env};
 const j=checked(spawn,tools.javac,['-version'],options,'javac version');
 if(!/^javac 21(?:[.\s]|$)/.test(j.stdout.trim()))throw Error('Java adapter requires JDK 21');
 const v=checked(spawn,tools.java,['-version'],options,'java version');
 if(!/version "21(?:[."])/.test(v.stderr))throw Error('Java adapter requires Java 21');
 const a=checked(spawn,tools.assembler,['--version'],options,'Binaryen version');
 if(!/^wasm-as version 133(?:\s|$)/.test(a.stdout.trim()))throw Error('Java adapter requires Binaryen 133');
 const classpath=[classes,...project.dependencies].join(delimiter);
 if(classes.includes(delimiter))throw Error('Build directory contains classpath separator');
 checked(spawn,tools.javac,['--release','21','-encoding','UTF-8','-proc:none','-implicit:none','-sourcepath',empty,'-classpath',project.dependencies.length?project.dependencies.join(delimiter):empty,'-d',classes,...project.sources],options,'javac');
 const wat=checked(spawn,process.execPath,[tools.compiler,'--wasi','-cp',classpath,project.mainClass.replaceAll('.','/'),'main'],options,'Java to WAT');
 if(!wat.stdout.trim().startsWith('(module'))throw Error('Java compiler did not emit WAT');
 const watPath=join(build,project.name+'.wat'),out=join(build,project.name+'.wasm');
 writeFileSync(watPath,wat.stdout,{flag:'wx'});
 checked(spawn,tools.assembler,[watPath,'--all-features','--disable-compact-imports','-o',out],options,'WAT assembly');
 ordinaryPath(out);
 const bytes=readFileSync(out);
 if(!WebAssembly.validate(bytes))throw Error('Invalid WebAssembly output');
 const module=new WebAssembly.Module(bytes);
 const allowed=new Set(['fd_write','fd_read','args_sizes_get','args_get','fd_prestat_get','fd_prestat_dir_name','path_open','fd_close']);
 if(WebAssembly.Module.imports(module).some(i=>i.module!=='wasi_snapshot_preview1'||i.kind!=='function'||!allowed.has(i.name)))throw Error('Unexpected Java module host import');
 const exports=WebAssembly.Module.exports(module);
 if(!exports.some(e=>e.name==='_start'&&e.kind==='function')||!exports.some(e=>e.name==='memory'&&e.kind==='memory'))throw Error('Expected WASI command exports');
 return out;
}
