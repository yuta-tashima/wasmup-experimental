import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, copyFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { mkdtempSync } from 'node:fs';

const pins = {
  'win32-x64': ['windows-amd64','7e780d3ee551b5f152b177fc25c64068c6cfcda790d303b434b8a673542c24c2','x86_64-windows.zip','c3646ee2de8cfcefe532e75852e1fd2728d78c3fcc43251794803a698d1c30ca'],
  'linux-x64': ['linux-amd64','8a65cb80f5cbb0667ec9b696cefdd4aa46d74451c35133469bcc1ec1fdbfe509','x86_64-linux.tar.xz','685466455dd42a14774a86c36c8f2e45cbb9bd6d92a850139315df60a75498a5'],
  'linux-arm64': ['linux-aarch64','f8863a4e4eae4fee1d96b433cd32345301681385cb389b5c2cfc8229eee3ea35','aarch64-linux.tar.xz','d737e077416d78fbfb0a008229ec27d6a0fd5a4924874b8c38b293c850cf4094'],
  'darwin-x64': ['macos-amd64','5364cdb9eda3ed09803b844425f5c0d70684c4c889eddd7ad36d0139314fa1b6','x86_64-macos.tar.xz','ea1818fa8cbb51524847ab2ad22197e0051594fdc96cbd0cc2afb65832e11925'],
  'darwin-arm64': ['macos-aarch64','52294f83ae09b00d1e6a393eedff1222f86b5d9b867feccc085d1d96d719fc7e','aarch64-macos.tar.xz','960e5216c7ebd7e9b45e6561d15821b8b801b7d54aee28c7b91921aeb30c65c8'],
};
const host = process.platform + '-' + process.arch;
if (host !== process.env.EXPECTED_HOST || !pins[host]) throw Error('Unexpected native host: ' + host);
if (process.env.RUNNER_ARCH?.toLowerCase() !== process.arch) throw Error('Runner architecture mismatch');
console.log('Native host:', host, process.version);
const root = mkdtempSync(join(process.env.RUNNER_TEMP || tmpdir(), 'componentize-py-'));
const sha = p => createHash('sha256').update(readFileSync(p)).digest('hex');
function exec(cmd,args,cwd=root) {
 const r = spawnSync(cmd,args,{cwd,encoding:'utf8',timeout:120000,maxBuffer:8*1024*1024});
 if(r.stdout) console.log(r.stdout.trim());
 if(r.stderr) console.log(r.stderr.trim());
 if(r.error || r.status!==0) throw Error(cmd+' failed: '+(r.error || r.status));
 return r.stdout.trim();
}
function fetch(url,name,expected) {
 const out=join(root,name);
 exec(process.platform==='win32'?'curl.exe':'curl',['--fail','--location','--silent','--show-error','--max-time','100','--output',out,url]);
 if(sha(out)!==expected) throw Error('SHA256 mismatch: '+name);
 console.log('Verified SHA256',name,expected);
 return out;
}
function extract(archive,name) {
 const dest=join(root,name); mkdirSync(dest);
 exec('tar',['-xf',archive,'-C',dest]);
 return dest;
}
function locate(dir,name) {
 const results=[];
 function walk(p){for(const e of readdirSync(p,{withFileTypes:true})){const f=join(p,e.name); if(e.isDirectory())walk(f); else if(e.isFile()&&e.name===name)results.push(f);}}
 walk(dir); if(results.length!==1)throw Error('Expected one '+name+', got '+results.length); return results[0];
}
const [cp,cpHash,wt,wtHash]=pins[host];
const cpName='componentize-py-v0.26.0-'+cp+'.tar.gz';
const wtName='wasmtime-v50.0.1-'+wt;
const wheel=fetch('https://files.pythonhosted.org/packages/21/9e/0e5a4dca1b6a0c069796e93524ab1bbfe99f5a8621b66d8834620caae7ca/componentize_py-0.26.0-cp39-abi3-macosx_10_12_x86_64.whl','componentize_py-0.26.0-cp39-abi3-macosx_10_12_x86_64.whl','6465b9155d879dde3e90411e7350d0c0c7b83175aa16a143056463c45b619b7b');
exec('python3',['-c','import platform,sys; print(sys.version,platform.machine()); assert platform.machine()=="x86_64" and sys.version_info >= (3,9)']);
const venv=join(root,'venv');
exec('python3',['-m','venv',venv]);
const python=join(venv,'bin','python');
exec(python,['-m','pip','install','--no-index','--no-deps',wheel]);
const wtDir=extract(fetch('https://github.com/bytecodealliance/wasmtime/releases/download/v50.0.1/'+wtName,wtName,wtHash),'runtime');
const srcDir=extract(fetch('https://static.crates.io/crates/componentize-py/componentize-py-0.26.0.crate','source.crate','36e9e7e44cb5d682e5e39a5316aa44171f43971eefb472f34d19bbeea9f5a73f'),'source');
const suffix=process.platform==='win32'?'.exe':'';
const compiler=join(venv,'bin','componentize-py');
const runtime=locate(wtDir,'wasmtime'+suffix);
if(!exec(compiler,['--version']).includes('0.26.0'))throw Error('Compiler version mismatch');
if(!exec(runtime,['--version']).includes('50.0.1'))throw Error('Runtime version mismatch');
const demo=join(srcDir,'componentize-py-0.26.0','examples','cli');
exec(compiler,['-d','../../wit','-w','wasi:cli/command@0.2.0','componentize','app','-o','cli.wasm'],demo);
const independent=join(root,'independent'); mkdirSync(independent);
const wasm=join(independent,'cli.wasm'); copyFileSync(join(demo,'cli.wasm'),wasm);
const result=exec(runtime,['run','cli.wasm'],independent);
if(result!=='Hello, world!')throw Error('Unexpected guest output: '+result);
console.log('WASM_BYTES='+statSync(wasm).size+' SHA256='+sha(wasm));
console.log('OFFICIAL_COMPONENT_QUALIFICATION_PASS '+host+': '+result);
