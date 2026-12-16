import {spawnSync} from 'node:child_process';
import {mkdirSync,mkdtempSync,readFileSync,writeFileSync,readdirSync} from 'node:fs';
import {join,dirname,resolve,delimiter} from 'node:path';
import {createHash} from 'node:crypto';
import {detectNativeHost,verifyBinaryArchitecture} from './install-python-toolchain.mjs';
const host=detectNativeHost();
if(host!==process.env.EXPECTED_HOST) throw Error('Wrong native host '+host);
const pins={
 'win32-x64':['x86_64-windows.zip','c3646ee2de8cfcefe532e75852e1fd2728d78c3fcc43251794803a698d1c30ca'],
 'win32-arm64':['aarch64-windows.zip','2fe15ad13e1ed2f975ff530a335aa6cc8cd63548517321fc9e96ab1dec9db046'],
 'linux-x64':['x86_64-linux.tar.xz','685466455dd42a14774a86c36c8f2e45cbb9bd6d92a850139315df60a75498a5'],
 'linux-arm64':['aarch64-linux.tar.xz','d737e077416d78fbfb0a008229ec27d6a0fd5a4924874b8c38b293c850cf4094'],
 'darwin-x64':['x86_64-macos.tar.xz','ea1818fa8cbb51524847ab2ad22197e0051594fdc96cbd0cc2afb65832e11925'],
 'darwin-arm64':['aarch64-macos.tar.xz','960e5216c7ebd7e9b45e6561d15821b8b801b7d54aee28c7b91921aeb30c65c8']};
const work=mkdtempSync(join(process.env.RUNNER_TEMP,'wasmup-python-'));
function run(cmd,args,env=process.env){const r=spawnSync(cmd,args,{encoding:'utf8',env,timeout:2400000,maxBuffer:16*1024*1024});console.log(r.stdout||'');if(r.stderr)console.error(r.stderr);if(r.error||r.status!==0)throw Error(cmd+' failed '+(r.error||r.status));return r.stdout;}
const [asset,hash]=pins[host];const name='wasmtime-v50.0.1-'+asset;const archive=join(work,name);
run(process.platform==='win32'?'curl.exe':'curl',['-fLsS','--max-time','120','-o',archive,'https://github.com/bytecodealliance/wasmtime/releases/download/v50.0.1/'+name]);
if(createHash('sha256').update(readFileSync(archive)).digest('hex')!==hash)throw Error('Wasmtime hash mismatch');
run('tar',['-xf',archive,'-C',work]);
const runtime=join(work,name.replace(/\.tar\.xz$|\.zip$/,''),'wasmtime'+(process.platform==='win32'?'.exe':''));
verifyBinaryArchitecture(readFileSync(runtime),host);
const env={...process.env,PATH:dirname(runtime)+delimiter+process.env.PATH};
run(runtime,['--version']);
run(process.execPath,['setup.mjs','--install-language','python'],env);
const receipts=readdirSync('.sandbox').filter(n=>n.startsWith('python-'));if(receipts.length!==1)throw Error('Expected one install');
const receipt=resolve('.sandbox',receipts[0],'receipt.json');
run(process.execPath,['setup.mjs','--with','python',receipt,'doctor'],env);
writeFileSync(join(work,'main.py'),`import sys,json\nfrom pathlib import Path\nassert sys.argv[1:]==['two words','--flag']\nassert Path('/data/input.txt').read_text()=='hello'\nPath('/data/output.txt').write_text(json.dumps({'total':15}))\nprint('G04_PASS')\n`);
writeFileSync(join(work,'input.txt'),'hello');writeFileSync(join(work,'pyproject.toml'),'[project]\nname="g04"\n[tool.wasmup]\nentry="main.py"\n');
for(const [action,file] of [['run','main.py'],['run-project','pyproject.toml']]){const out=run(process.execPath,['setup.mjs','--with','python',receipt,action,join(work,file),'--dir',work+'::/data','--','two words','--flag'],env);if(!out.includes('G04_PASS')||JSON.parse(readFileSync(join(work,'output.txt'),'utf8')).total!==15)throw Error('Guest verification failed');}
console.log('WASMUP_PYTHON_INTEGRATION_PASS '+host);