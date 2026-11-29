import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { rustToolchain, withRust } from './sandbox-toolchain.mjs';
import { setupUser, userSelection } from './windows-user.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const skip = process.platform !== 'win32' || process.arch !== 'x64';
const receipt = { status:'PASS', rustup:'1.29.2', rust:'1.99.1', host:'x86_64-pc-windows-gnu', target:'wasm32-wasip1',
  bootstrapSha256:'d2845ad914acf5add202100c0a7ddf19ab1c3e52521e12841bafff13888e49bb',
  manifestSha256:'fb152be80975c194aa5fc684b2aec3a6e14e2b855efe2faa4e5f8ae6e590f463',
  smoke:'compiled WASM; runtime not tested by installer' };
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'wasmup-rust-selection-'));
  const compiler = join(dir,'rustup','toolchains','1.99.1-x86_64-pc-windows-gnu','bin','rustc.exe');
  mkdirSync(dirname(compiler), {recursive:true});
  writeFileSync(compiler, '');
  writeFileSync(join(dir,'result.json'), '\uFEFF'+JSON.stringify(receipt));
  return {dir,compiler};
}
test('Rust selection requires successful pinned receipt and exact compiler path', {skip}, () => {
  const {dir,compiler}=fixture();
  assert.equal(rustToolchain(dir).compiler, compiler);
  for (const change of [{status:'FAIL'},{rust:'stable'},{target:'wasm32-unknown-unknown'},{bootstrapSha256:'wrong'},{manifestSha256:'wrong'}]) {
    writeFileSync(join(dir,'result.json'), JSON.stringify({...receipt,...change}));
    assert.throws(()=>rustToolchain(dir), /successful pinned Rust/);
  }
});
test('Rust selection cannot replace another selection or fall back without C/C++ selection', {skip}, () => {
  const {dir}=fixture();
  assert.throws(()=>withRust(undefined,dir));
  assert.throws(()=>withRust({platform:'linux-x64'},dir));
  assert.throws(()=>withRust({rust:{}},dir));
  const result=spawnSync(process.execPath,[join(root,'cli.mjs'),'--rust-root',dir,'doctor'],{encoding:'utf8'});
  assert.equal(result.status,2,result.stderr);
});
const cRoot=process.env.WASMUP_TEST_TOOLCHAIN_ROOT;
const rustRoot=process.env.WASMUP_TEST_RUST_ROOT;
test('real combined selection persists and runs Rust in a fresh session', {skip:skip || !cRoot || !rustRoot}, () => {
  const dir=mkdtempSync(join(tmpdir(),'wasmup-rust-user-'));
  const target=join(dir,'selection');
  const cli=join(root,'cli.mjs');
  assert.equal(setupUser([cRoot,'--rust-root',rustRoot,'--user-directory',target],cli),0);
  const config=join(target,'selection.json');
  assert.equal(userSelection(config).rust.root,rustToolchain(rustRoot).root);
  const ps=join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
  const q=s=>"'"+s.replaceAll("'","''")+"'";
  const command="$before=[string]$env:PATH; . "+q(join(target,'activate.ps1'))+"; wasmup doctor; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; wasmup run "+q(join(root,'hello.rs'))+"; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; if ([string]$env:PATH -cne $before) { exit 9 }; exit 0";
  const r=spawnSync(ps,['-NoProfile','-NonInteractive','-Command',command],{cwd:dir,encoding:'utf8',env:{...process.env,PATH:'',Path:''},timeout:60000});
  assert.ifError(r.error);
  assert.equal(r.status,0,r.stdout+r.stderr);
  assert.match(r.stdout,/rustc target wasm32-wasip1: available/);
  assert.match(r.stdout,/Hello from Rust WASMUP/);
  assert.doesNotMatch(r.stdout,/\.toolchains[\\/]/);
});
