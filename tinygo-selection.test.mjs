import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {tinyGoToolchain,withTinyGo} from './sandbox-toolchain.mjs';
import {selectedToolEnv} from './cli.mjs';
import {setupUser,userSelection} from './windows-user.mjs';
const root=dirname(fileURLToPath(import.meta.url));
const host=process.platform+'/'+process.arch;
const pins=JSON.parse(readFileSync(join(root,'scripts','official-pins-tinygo.json'),'utf8'));
const skip=!pins.hosts[host];
function fixture() {
  const dir=mkdtempSync(join(tmpdir(),'wasmup-tinygo-selection-'));
  const suffix=process.platform==='win32'?'.exe':'';
  for(const path of ['tools/go/go/bin/go','tools/tinygo/tinygo/bin/tinygo','tools/binaryen/binaryen-version_133/bin/wasm-opt']){
    const p=join(dir,path+suffix); mkdirSync(dirname(p),{recursive:true});writeFileSync(p,'');
  }
  const receipt={status:'PASS',host,run:dir,versions:{tinygo:pins.tinygo,go:pins.go,binaryen:pins.binaryen},assets:pins.hosts[host].map(a=>({...a,entries:1})),smoke:'compiled WASM; runtime not tested by installer'};
  writeFileSync(join(dir,'result.json'),JSON.stringify(receipt));
  return {dir,receipt};
}
test('TinyGo selection validates receipt, host, pins and dependencies',{skip},()=>{
  const {dir,receipt}=fixture();
  const t=tinyGoToolchain(dir);
  assert.equal(t.version,'0.44.0');
  assert.throws(()=>withTinyGo(undefined,dir));
  assert.throws(()=>withTinyGo({tinygo:{}},dir));
  assert.equal(withTinyGo({platform:t.platform},dir).tinygo.root,dir);
  assert.throws(()=>withTinyGo({platform:t.platform==='linux-x64'?'linux-arm64':'linux-x64'},dir),/must match the host/);
  for(const change of [{status:'FAIL'},{host:'wrong'},{run:join(dir,'other')},{versions:{}},{assets:[]}]){
    writeFileSync(join(dir,'result.json'),JSON.stringify({...receipt,...change}));
    assert.throws(()=>tinyGoToolchain(dir),/successful pinned TinyGo/);
  }
});
test('TinyGo child environment does not reuse inherited Go settings or cache',{skip},()=>{
  const {dir}=fixture(),t=tinyGoToolchain(dir);
  const env=selectedToolEnv('tinygo',{tinygo:t},{Path:'untrusted',GOROOT:'other',GOFLAGS:'bad',LOCALAPPDATA:'other',SystemRoot:'C:\\Windows'});
  assert.equal(env.GOROOT,t.goRoot);
  assert.equal(env.GOTOOLCHAIN,'local');
  assert.equal(env.GOPROXY,'off');
  assert.equal(env.LOCALAPPDATA,join(dir,'localappdata'));
  assert.equal(env.GOCACHE,join(dir,'gocache'));
  assert.ok(!('GOFLAGS' in env) && !('Path' in env));
  assert.ok(!env.PATH.includes('untrusted'));
});
const c=process.env.WASMUP_TEST_TOOLCHAIN_ROOT,r=process.env.WASMUP_TEST_RUST_ROOT,g=process.env.WASMUP_TEST_TINYGO_ROOT;
test('real Windows saved four-language selection and Go execution',{skip:process.platform!=='win32'||!c||!r||!g},()=>{
  const dir=mkdtempSync(join(tmpdir(),'wasmup-tinygo-user-'));
  const target=join(dir,'selection');
  setupUser([c,'--rust-root',r,'--tinygo-root',g,'--user-directory',target],join(root,'cli.mjs'));
  assert.equal(userSelection(join(target,'selection.json')).tinygo.root,g);
  const ps=join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
  const q=s=>"'"+s.replaceAll("'","''")+"'";
  const command="$before=[string]$env:PATH; . "+q(join(target,'activate.ps1'))+"; wasmup doctor; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; wasmup run "+q(join(root,'hello_go.go'))+"; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; if ([string]$env:PATH -cne $before) { exit 9 }; exit 0";
  const result=spawnSync(ps,['-NoProfile','-NonInteractive','-Command',command],{cwd:dir,encoding:'utf8',env:{...process.env,PATH:'',Path:''},timeout:180000});
  assert.ifError(result.error);
  assert.equal(result.status,0,result.stdout+result.stderr);
  assert.match(result.stdout,/tinygo: available/);
  assert.match(result.stdout,/Hello from Go WASMUP/);
  assert.doesNotMatch(result.stdout,/\.toolchains[\\/]/);
});
