import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,mkdirSync,readFileSync,writeFileSync,existsSync} from 'node:fs';
import {join,resolve,dirname} from 'node:path';
import {luaSource,luaSourcesFromReceipt,luaVersion} from './lua-experimental.mjs';
import {languagePlan} from './language-selection.mjs';
import {sandboxToolchain} from './sandbox-toolchain.mjs';

test('Lua is opt-in on all six native targets',()=>{
  assert.equal(luaVersion,'5.5.1');
  assert.equal(luaSource('test.lua'),true);
  assert.equal(luaSource('test.luac'),false);
  for(const os of ['win32','linux','darwin'])for(const arch of ['x64','arm64']){
    assert.deepEqual(languagePlan(['--plan-languages','lua'],os,arch),[['--install-language','lua']]);
    assert.deepEqual(languagePlan(['--plan-languages','c','lua'],os,arch),[['--install-c-cpp'],['--install-language','lua']]);
  }
  assert.throws(()=>languagePlan(['--plan-languages','lua'],'linux','riscv64'));
  assert.throws(()=>luaSourcesFromReceipt('relative'),/absolute/);
});

const common=process.env.WASMUP_LUA_COMMON_ROOT, root=process.env.WASMUP_LUA_ROOT;
test('Lua sources, WASI command, arguments, stdin, stderr, pcall, mapped file and exit', {skip:!common||!root,timeout:180000},()=>{
  const tools=sandboxToolchain(common);
  luaSourcesFromReceipt(root);
  const fixture=mkdtempSync(join(tools.root,'workspace','lua-test-'));
  const mapped=join(fixture,'mapped');mkdirSync(mapped);
  writeFileSync(join(mapped,'input.txt'),'mapped content\n');
  const script=join(fixture,'script.lua');
  writeFileSync(script,[
    '#!/usr/bin/env lua',
    'assert(_VERSION == "Lua 5.5")',
    'assert(arg[0] == "main.lua" and arg[1] == "abc" and arg[2] == "--option")',
    'local a,b = ...; assert(a == arg[1] and b == arg[2])',
    'assert(io.read("*l") == "stdin-value")',
    'local f = assert(io.open("/data/input.txt","r")); assert(f:read("*l") == "mapped content"); f:close()',
    'assert(not os.execute()); assert(not os.execute("ignored")); assert(not io.tmpfile())',
    'assert(not pcall(os.tmpname))',
    'local ok, err = pcall(function() error("protected error") end); assert(not ok and err:find("protected error"))',
    'assert(math.floor(3.5)==3 and table.concat({"a","b"},",")=="a,b")',
    'print("lua qualification pass"); io.stderr:write("stderr-value\\n"); os.exit(7)'
  ].join('\n'));
  const base=['cli.mjs','--toolchain-root',common,'--lua-root',root];
  const node=(args,options={})=>spawnSync(process.execPath,[...base,...args],{encoding:'utf8',shell:false,...options});
  const ready=node(['doctor']);assert.equal(ready.status,0,ready.stderr);
  const r=node(['run',script,'--dir',mapped+'::/data','--','abc','--option'],{input:'stdin-value\n'});
  assert.equal(r.status,7,r.stdout+'\n'+r.stderr);
  assert.match(r.stdout,/lua qualification pass/);assert.match(r.stderr,/stderr-value/);
  const modulePath=r.stdout.split(/\r?\n/).find(s=>s.startsWith('Built: ')).slice(7);
  const mod=new WebAssembly.Module(readFileSync(modulePath));
  assert.ok(WebAssembly.Module.exports(mod).some(e=>e.name==='_start'));
  const notice=readFileSync(join(dirname(modulePath),'LUA-LICENSE.txt'),'utf8');
  assert.match(notice,/Copyright \(C\) 1994-2026 Lua.org, PUC-Rio/);
  assert.equal(Buffer.from(WebAssembly.Module.customSections(mod,'wasmup.lua.license')[0]).toString(),notice);
  const wasmtime=join(tools.runtimeRoot,process.platform==='win32'?'wasmtime.exe':'wasmtime');
  const denied=spawnSync(wasmtime,['run','-C','cache=n',modulePath,'abc','--option'],{input:'stdin-value\n',encoding:'utf8',shell:false});
  assert.notEqual(denied.status,0);assert.doesNotMatch(denied.stdout,/lua qualification pass/);
  const invalid=join(fixture,'invalid.lua');writeFileSync(invalid,'local = broken syntax\n');
  const bad=node(['run',invalid]);assert.equal(bad.status,1,bad.stdout+'\n'+bad.stderr);assert.match(bad.stderr,/main\.lua/);
  const wrong=node(['build',script,'--dir',mapped+'::/data']);assert.equal(wrong.status,2);
  const conflict=node(['--go-root',root,'doctor']);assert.equal(conflict.status,2);
});
test('Lua Easy Setup selection (ordinary-user host)', {skip:!process.env.WASMUP_LUA_SELECTION||!root,timeout:120000},()=>{
  const r=spawnSync(process.execPath,['setup.mjs','--selection-file',process.env.WASMUP_LUA_SELECTION,'--with','lua',root,'run','research/lua/hello.lua'],{encoding:'utf8',shell:false});
  assert.equal(r.status,0,r.stdout+'\n'+r.stderr);
  assert.match(r.stdout,/Hello from Lua WASMUP/);
});
