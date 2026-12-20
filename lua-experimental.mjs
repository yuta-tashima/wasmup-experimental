// Embed Lua text in a WASI command built from pinned upstream C sources.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync, readdirSync, mkdtempSync, writeFileSync, copyFileSync } from 'node:fs';
import { extname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { projectBuildResult, projectToolEnv, projectWorkspace } from './project-build.mjs';

const pins = JSON.parse(readFileSync(new URL('./scripts/official-pins-lua.json', import.meta.url), 'utf8'));
export const luaVersion = pins.version;
export const luaSource = input => typeof input === 'string' && extname(input).toLowerCase() === '.lua';
const host = () => process.platform + '/' + process.arch;
const sha = data => createHash('sha256').update(data).digest('hex');

function plain(path, dir = false) {
  const s = lstatSync(path, {throwIfNoEntry:false});
  if (!s || s.isSymbolicLink() || !(dir ? s.isDirectory() : s.isFile()))
    throw Error('Expected regular Lua ' + (dir?'directory: ':'file: ') + path);
  return realpathSync.native(path);
}

export function luaSourcesFromReceipt(input) {
  if (!isAbsolute(input)) throw Error('--lua-root requires an absolute installer run');
  const run = plain(input, true);
  const receipt = JSON.parse(readFileSync(plain(join(run,'result.json')), 'utf8'));
  if (receipt.schemaVersion !== 1 || receipt.status !== 'PASS' || receipt.host !== host() ||
      receipt.version !== pins.version || receipt.archive !== pins.archive || receipt.sha256 !== pins.sha256 ||
      receipt.sourceRoot !== 'src') throw Error('Expected successful pinned Lua source receipt');
  const src = plain(join(run,'src'), true);
  const names = Object.keys(pins.files).sort();
  if (JSON.stringify(readdirSync(src).sort()) !== JSON.stringify(names)) throw Error('Unexpected Lua source entries');
  for (const name of names) {
    if (sha(readFileSync(plain(join(src,name)))) !== pins.files[name]) throw Error('Lua source hash mismatch: '+name);
  }
  return {run, src, names, version:pins.version};
}

// Embed the exact upstream Lua copyright and permission notice in each artifact,
// and provide a readable companion notice (retain when stripping custom sections).
function luaNotice(src) {
  const header = readFileSync(join(src,'lua.h'),'utf8');
  const start = header.lastIndexOf('* Copyright (C)');
  if (start < 0) throw Error('Missing Lua license');
  const lines = header.slice(start).split(/\r?\n/);
  const closing = lines.findIndex(line=>/^\*{4,}\//.test(line));
  if (closing < 1) throw Error('Missing Lua license boundary');
  return lines.slice(0,closing).map(line=>line.replace(/^\* ?/, '')).join('\n').trim()+'\n';
}
function leb(n) {
  const bytes=[];
  do {const b=n&127;n=Math.floor(n/128);bytes.push(n?b|128:b);} while(n);
  return Buffer.from(bytes);
}
function custom(name, text) {
  const label=Buffer.from(name), content=Buffer.from(text);
  const payload=Buffer.concat([leb(label.length),label,content]);
  return Buffer.concat([Buffer.from([0]),leb(payload.length),payload]);
}
export function buildLua(input, selected, tool, {spawn=spawnSync}={}) {
  const source=plain(resolve(input));
  if (!luaSource(source)) throw Error('Expected Lua source file');
  if (lstatSync(source).size > 8*1024*1024) throw Error('Lua source exceeds 8 MiB');
  let data=readFileSync(source);
  if(data.subarray(0,3).equals(Buffer.from([239,187,191])))data=data.subarray(3);
  if(data[0]===35){const n=data.indexOf(10);data=n<0?Buffer.from('\n'):data.subarray(n);}
  const dir=mkdtempSync(join(projectWorkspace(selected),'lua-'));
  const output=join(dir,'main.wasm');
  const chunks=[];
  for(let i=0;i<data.length;i+=32) chunks.push(Array.from(data.subarray(i,i+32)).join(','));
  writeFileSync(join(dir,'lua-source.h'),'static const unsigned char wasmup_source[] = {'+
    (chunks.length?chunks.join(',\n'):'0')+'};\nstatic const size_t wasmup_source_size = '+data.length+';\n',{flag:'wx'});
  const clang=join(selected.sdkRoot,'bin',process.platform==='win32'?'clang.exe':'clang');
  const entry=join(dir,'lua-entry.c');
  copyFileSync(fileURLToPath(new URL('./lua-entry.c',import.meta.url)),entry);
  const result=spawn(clang,[
    '--target=wasm32-wasip1','-D_WASI_EMULATED_SIGNAL','-D_WASI_EMULATED_PROCESS_CLOCKS','-DL_tmpnam=256',
    '-mllvm','-wasm-enable-sjlj','-mllvm','-wasm-use-legacy-eh=false',
    '-O2','-g0','-Wl,--strip-all','-Wno-deprecated-declarations','-I',tool.src,
    entry,...tool.names.filter(n=>n.endsWith('.c')).map(n=>join(tool.src,n)),
    '-lm','-lsetjmp','-lwasi-emulated-signal','-lwasi-emulated-process-clocks','-o',output
  ],{cwd:dir,stdio:'inherit',shell:false,env:{...projectToolEnv(),TMP:dir,TEMP:dir,TMPDIR:dir}});
  const built=projectBuildResult(result,output,'Lua experimental');
  if(typeof built==='number') return built;
  const notice=luaNotice(tool.src);
  const module=Buffer.concat([readFileSync(output),custom('wasmup.lua.license',notice)]);
  const parsed=new WebAssembly.Module(module);
  if(!WebAssembly.Module.exports(parsed).some(e=>e.name==='_start'&&e.kind==='function'))
    throw Error('Lua command is missing _start');
  writeFileSync(output,module);
  writeFileSync(join(dir,'LUA-LICENSE.txt'),notice,{flag:'wx'});
  return output;
}
