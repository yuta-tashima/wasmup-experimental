import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,writeFileSync,readFileSync,mkdirSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {sandboxToolchain} from './sandbox-toolchain.mjs';
import {detect,commandAvailable} from './cli.mjs';
const native=process.platform==='win32'&&process.arch==='arm64';
const pins=JSON.parse(readFileSync(new URL('./scripts/official-pins-windows-arm64.json',import.meta.url),'utf8'));
test('ARM64 exact asset names and SHA256',()=>{
  assert.equal(pins.platform,'windows-arm64');
  assert.deepEqual(pins.assets.map(a=>[a.archive,a.sha256]),[
    ['wasi-sdk-34.0-arm64-windows.tar.gz','45e1c71f3e965621e7b98ebe1d37b0e4b1f77f3e8072113ffb4534e67b1a4b7c'],
    ['wasmtime-v50.0.1-aarch64-windows.zip','2fe15ad13e1ed2f975ff530a335aa6cc8cd63548517321fc9e96ab1dec9db046']
  ]);
});
test('ARM64 selected core does not fall back to Go or Rust',()=>{
  const context={platform:'windows-arm64',sdkRoot:'fake-sdk',runtimeRoot:'fake-runtime'};
  assert.equal(detect('hello.c',context).compiler,'clang');
  assert.equal(detect('hello.cpp',context).compiler,'clang++');
  assert.equal(detect('hello.rs',context),null);
  assert.equal(detect('hello.go',context),null);
  assert.equal(commandAvailable('tinygo',context),false);
  assert.equal(commandAvailable('rustc',context),false);
});
test('ARM64 receipts are host-specific and require both language outputs',()=>{
  const dir=mkdtempSync(join(tmpdir(),'wasmup-arm64-'));
  const report={platform:'windows-arm64',status:'PASS',run:dir,output:['Hello from WASMUP'],cppOutput:['Hello from C++ WASMUP'],assets:pins.assets.map(a=>({...a,entries:1}))};
  const receipt=join(dir,'result.json');
  writeFileSync(receipt,JSON.stringify(report));
  if(!native){assert.throws(()=>sandboxToolchain(dir),/native Windows ARM64/);return;}
  for(const file of ['tools/wasi-sdk/wasi-sdk-34.0-arm64-windows/bin/clang.exe','tools/wasi-sdk/wasi-sdk-34.0-arm64-windows/bin/clang++.exe','tools/wasmtime/wasmtime-v50.0.1-aarch64-windows/wasmtime.exe']){
    const p=join(dir,file);mkdirSync(dirname(p),{recursive:true});writeFileSync(p,'');
  }
  mkdirSync(join(dir,'tools/wasi-sdk/wasi-sdk-34.0-arm64-windows/share/wasi-sysroot'),{recursive:true});
  mkdirSync(join(dir,'workspace'));
  assert.equal(sandboxToolchain(dir).platform,'windows-arm64');
  for(const change of [{platform:undefined},{cppOutput:undefined},{assets:[]}]){
    writeFileSync(receipt,JSON.stringify({...report,...change}));
    assert.throws(()=>sandboxToolchain(dir));
  }
});

test('Windows ARM64 rejects both go.mod project commands with a selected native toolchain',{
  skip: !native || !process.env.WASMUP_TEST_TOOLCHAIN_ROOT,
},()=>{
  const cli=fileURLToPath(new URL('./cli.mjs',import.meta.url));
  const manifest=fileURLToPath(new URL('./examples/project-go/go.mod',import.meta.url));
  for(const command of ['build-project','run-project']){
    const result=spawnSync(process.execPath,[cli,'--toolchain-root',process.env.WASMUP_TEST_TOOLCHAIN_ROOT,command,manifest],{
      encoding:'utf8',shell:false,timeout:30000,
    });
    assert.ifError(result.error);
    assert.equal(result.status,2,result.stderr);
    assert.match(result.stderr,/unsupported on Windows ARM64 because native TinyGo is unavailable/);
    assert.equal(result.stdout,'');
  }
});
