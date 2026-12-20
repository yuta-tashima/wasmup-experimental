// Dedicated hosted CI: standard-user installer tested on POSIX; Windows
// hosted runners exercise pinned upstream SDK extraction + explicit CLI only.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {existsSync,readdirSync,readFileSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {sandboxToolchain} from '../sandbox-toolchain.mjs';
const win = process.platform === 'win32';
const actual = process.platform + '-' + process.arch;
assert.equal(actual, process.env.EXPECTED_HOST);
assert.equal(process.env.GITHUB_ACTIONS, 'true');
assert.ok(!existsSync('.sandbox'), 'Expected fresh checkout');
const run = (file,args,env=process.env) => {
  const r=spawnSync(file,args,{stdio:'inherit',env,shell:false});
  assert.ifError(r.error);
  assert.equal(r.status,0,file+' '+args.join(' '));
};
const node=(args,env)=>run(process.execPath,args,env);
const python=(args)=>run('python',args);
const only=(prefix)=>{
  const dirs=readdirSync('.sandbox',{withFileTypes:true}).filter(e=>e.isDirectory()&&e.name.startsWith(prefix));
  assert.equal(dirs.length,1,'Expected exactly one '+prefix+' run');
  return resolve('.sandbox',dirs[0].name);
};
python(['-B','install-go.py','--plan']);
python(['-B','test_install_go.py']);
if(win){
  console.log('WINDOWS_HOSTED_EXPLICIT_COMMON_INSTALL; no ordinary-user installer qualification');
  run('powershell.exe',['-NoProfile','-NonInteractive','-File','install.ps1','-Install']);
}else{
  assert.notEqual(process.getuid(),0);
  node(['setup.mjs','--install-c-cpp']);
}
const common=only(win?'c-hello-':process.platform==='darwin'?'macos-c-hello-':'linux-c-hello-');
sandboxToolchain(common);
let sdk;
if(win){
  python(['-B','scripts/ci-go-windows-sdk.py']);
  sdk=join(only('go-ci-sdk-'),'tools','go');
}else{
  python(['-B','install-go.py','--install']);
  const go=only('go-standard-setup-');
  const receipt=JSON.parse(readFileSync(join(go,'result.json'),'utf8'));
  assert.equal(receipt.status,'PASS');
  assert.equal(receipt.host,actual.replace('-','/'));
  sdk=join(go,'tools','go','go');
  node(['setup.mjs','--with','go',join(go,'result.json'),'run','hello_go.go']);
  node(['setup.mjs','--with','go',join(go,'result.json'),'run-project','examples/project-go/go.mod']);
  console.log('STANDARD_USER_GO_INSTALL_AND_EASY_SETUP_PASS');
}
const env={...process.env,WASMUP_STANDARD_GO_ROOT:sdk,WASMUP_STANDARD_GO_COMMON_ROOT:common};
if(win){
  // The hosted runner is elevated and cannot qualify the normal-user
  // Easy Setup receipt reuse. Keep its guard intact and omit only the
  // actual ordinary-user integration test (mocked Easy Setup tests remain).
  delete env.WASMUP_EASY_SETUP_TEST_RECEIPT;
  console.log('WINDOWS_HOSTED_STANDARD_USER_EASY_SETUP_NOT_QUALIFIED');
}else env.WASMUP_EASY_SETUP_TEST_RECEIPT=common;
node(['--test','--test-concurrency=1','go-standard.test.mjs','go-standard.integration.test.mjs','cli.test.mjs','language-menu.test.mjs','language-selection.test.mjs','easy-setup.test.mjs'],env);
console.log('STANDARD_GO_CLI_RUNTIME_PASS '+actual);
