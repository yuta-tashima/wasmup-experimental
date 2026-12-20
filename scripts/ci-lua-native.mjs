// Native, public-only source qualification.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {existsSync,readdirSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {luaSourcesFromReceipt} from '../lua-experimental.mjs';
import {sandboxToolchain} from '../sandbox-toolchain.mjs';
const actual=process.platform+'-'+process.arch,win=process.platform==='win32';
assert.equal(process.env.GITHUB_ACTIONS,'true');
assert.equal(actual,process.env.EXPECTED_HOST);
assert.equal(process.version,'v24.19.0');
assert.ok(!existsSync('.sandbox'));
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
node(['setup.mjs','--plan-languages','c','lua']);
assert.ok(!existsSync('.sandbox'));
if(win){
  // Windows hosted runners are elevated; test explicit source setup/CLI,
  // not ordinary-user Easy Setup. The source installer writes no executables.
  run('powershell.exe',['-NoProfile','-NonInteractive','-File','install.ps1','-Install']);
  run('python',['-B','install-lua.py','--install']);
}else{
  assert.notEqual(process.getuid(),0);
  node(['setup.mjs','--install-c-cpp']);
  node(['setup.mjs','--install-languages','lua']);
}
const common=only(win?'c-hello-':process.platform==='darwin'?'macos-c-hello-':'linux-c-hello-');
sandboxToolchain(common);
const lua=only('lua-source-setup-');
luaSourcesFromReceipt(lua);
const env={...process.env,WASMUP_LUA_COMMON_ROOT:common,WASMUP_LUA_ROOT:lua};
if(!win){
  env.WASMUP_LUA_SELECTION=join(only('easy-c-cpp-'),'selection.json');
  env.WASMUP_EASY_SETUP_TEST_RECEIPT=common;
}else{
  delete env.WASMUP_LUA_SELECTION;delete env.WASMUP_EASY_SETUP_TEST_RECEIPT;
}
node(['--test','--test-concurrency=1','lua-experimental.test.mjs','language-menu.test.mjs','language-selection.test.mjs','easy-setup.test.mjs','cli.test.mjs'],env);
console.log('LUA_CLI_RUNTIME_PASS '+actual);
