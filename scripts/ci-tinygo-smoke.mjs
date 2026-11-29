// Native smoke: explicit C/C++, Rust and TinyGo roots, without inherited PATH.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { sandboxToolchain, withRust, withTinyGo } from '../sandbox-toolchain.mjs';
import { selectedToolEnv } from '../cli.mjs';
import { setupUser, userSelection } from '../windows-user.mjs';

const root=dirname(dirname(fileURLToPath(import.meta.url)));
assert.ok([5,6].includes(process.argv.length),'Usage: node scripts/ci-tinygo-smoke.mjs <c-run> <rust-run> <tinygo-run> [selection-directory]');
const [c,rust,go,destination]=process.argv.slice(2).map(p=>resolve(p));
const selected=withTinyGo(withRust(sandboxToolchain(c),rust),go);
const receiptFiles=[join(c,'result.json'),join(rust,'result.json'),join(go,'result.json'),join(rust,'hello_rust.wasm'),join(go,'hello_go.wasm')];
const hash=p=>createHash('sha256').update(readFileSync(p)).digest('hex');
const before=receiptFiles.map(hash);
const env={...process.env,PATH:'',Path:'',GOROOT:'invalid-inherited-goroot',GOFLAGS:'-invalid-inherited-flag'};
function invoke(...args) {
  const r=spawnSync(process.execPath,[join(root,'cli.mjs'),'--toolchain-root',c,'--rust-root',rust,'--tinygo-root',go,...args],
    {cwd:join(c,'workspace'),env,encoding:'utf8',timeout:240000});
  process.stdout.write(r.stdout??'');process.stderr.write(r.stderr??'');
  assert.ifError(r.error);assert.equal(r.status,0,'CLI failed: '+args[0]);
  return r.stdout.trim().split(/\r?\n/);
}
const doctor=invoke('doctor');
for(const tool of ['clang','clang++','wasmtime'])assert.ok(doctor.some(line=>line.startsWith(tool+': available ('+c)));
assert.ok(doctor.includes('rustc: available ('+selected.rust.compiler+')'));
assert.ok(doctor.includes('rustc target wasm32-wasip1: available'));
assert.ok(doctor.includes('tinygo: available ('+selected.tinygo.compiler+')'));
const cache=spawnSync(selected.tinygo.compiler,['env','GOCACHE','GOROOT','TINYGOROOT'],{env:selectedToolEnv('tinygo',selected,env),encoding:'utf8',timeout:30000});
assert.ifError(cache.error);assert.equal(cache.status,0,cache.stderr);
const [cachePath,goRoot,tinyRoot]=cache.stdout.trim().split(/\r?\n/);
const cacheRelative=relative(go,cachePath);
assert.ok(cacheRelative && !isAbsolute(cacheRelative) && !cacheRelative.startsWith('..'),'TinyGo cache escapes selected run');
assert.equal(resolve(goRoot),selected.tinygo.goRoot);
assert.equal(resolve(tinyRoot),selected.tinygo.tinyRoot);
console.log('Isolated TinyGo cache: '+cachePath);
const modules=[];
for(const [file,hello] of [['hello.c','Hello from WASMUP'],['hello_cpp.cpp','Hello from C++ WASMUP'],['hello.rs','Hello from Rust WASMUP'],['hello_go.go','Hello from Go WASMUP'],['hello_go.go','Hello from Go WASMUP']]){
  const output=invoke('run',join(root,file));
  assert.equal(output.length,2);assert.ok(output[0].startsWith('Built: '));assert.equal(output[1],hello);
  const module=output[0].slice(7);
  assert.match(relative(join(c,'workspace'),module),/^cli-[^\\/]+[\\/][^\\/]+\.wasm$/);
  assert.ok(!modules.includes(module));modules.push(module);
  receiptFiles.push(module);before.push(hash(module));
  assert.deepEqual(invoke('run',module),[hello]);
}
assert.deepEqual(receiptFiles.map(hash),before);
const target=destination??join(root,'.sandbox','four-language-selection-'+randomUUID());
setupUser([c,'--rust-root',rust,'--tinygo-root',go,'--user-directory',target],join(root,'cli.mjs'));
assert.equal(userSelection(join(target,'selection.json')).tinygo.root,go);
console.log('PASS: selected C/C++/Rust/TinyGo, isolated cache, preserved artifacts');
console.log('FOUR_LANGUAGE_SELECTION='+target);
