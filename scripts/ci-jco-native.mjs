// Six-host source-only qualification using upstream native toolchains.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {existsSync,readdirSync,realpathSync} from 'node:fs';
import {resolve,join,dirname,basename} from 'node:path';
import {jcoToolsFromReceipt} from '../install-javascript.mjs';
import {sandboxToolchain} from '../sandbox-toolchain.mjs';
const actual=process.platform+'-'+process.arch,win=process.platform==='win32';
assert.equal(process.env.GITHUB_ACTIONS,'true');
assert.equal(actual,process.env.EXPECTED_HOST);
assert.equal(process.version,'v24.19.0');
assert.ok(!existsSync('.sandbox'),'Expected fresh checkout');
const npm=realpathSync(win?join(dirname(process.execPath),'node_modules','npm','bin','npm-cli.js'):join(dirname(process.execPath),'npm'));
assert.equal(basename(npm),'npm-cli.js');
function run(file,args,env=process.env){
 const r=spawnSync(file,args,{stdio:'inherit',env,shell:false});
 assert.ifError(r.error);assert.equal(r.status,0,file+' '+args.join(' '));
}
const node=(args,env)=>run(process.execPath,args,env);
function only(prefix){
 const matches=readdirSync('.sandbox',{withFileTypes:true}).filter(e=>e.isDirectory()&&e.name.startsWith(prefix));
 assert.equal(matches.length,1,'Expected exactly one '+prefix+' run');
 return resolve('.sandbox',matches[0].name);
}
node(['setup.mjs','--plan-languages','javascript','typescript','--npm-cli',npm]);
assert.ok(!existsSync('.sandbox'));
if(win){
 console.log('WINDOWS_HOSTED_EXPLICIT_COMMON_INSTALL; no standard-user Easy Setup qualification');
 run('powershell.exe',['-NoProfile','-NonInteractive','-File','install.ps1','-Install']);
 node(['install-javascript.mjs',npm,resolve('.sandbox')]);
}else{
 assert.notEqual(process.getuid(),0);
 node(['setup.mjs','--install-c-cpp']);
 node(['setup.mjs','--install-languages','javascript','typescript','--npm-cli',npm]);
}
const common=only(win?'c-hello-':process.platform==='darwin'?'macos-c-hello-':'linux-c-hello-');
sandboxToolchain(common);
const jco=only('jco-install-'),tools=jcoToolsFromReceipt(jco);
const env={...process.env,WASMUP_JCO_CLI:tools.entry,WASMUP_JCO_WIT:tools.wit,WASMUP_JCO_COMMON_ROOT:common};
if(!win){
 env.WASMUP_JCO_SETUP_RUN=jco;
 env.WASMUP_JCO_SETUP_SELECTION=join(only('easy-c-cpp-'),'selection.json');
 env.WASMUP_EASY_SETUP_TEST_RECEIPT=common;
}else{
 // Hosted Windows images are elevated. Preserve ordinary-user guards.
 delete env.WASMUP_JCO_SETUP_RUN;delete env.WASMUP_JCO_SETUP_SELECTION;delete env.WASMUP_EASY_SETUP_TEST_RECEIPT;
}
node(['--test','--test-concurrency=1','javascript-experimental.test.mjs','language-selection.test.mjs','language-menu.test.mjs','easy-setup.test.mjs','cli.test.mjs'],env);
console.log('JCO_CLI_RUNTIME_PASS '+actual);
