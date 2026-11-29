// Native smoke with explicit successful C/C++ and Rust installations.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { sandboxToolchain, withRust } from '../sandbox-toolchain.mjs';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
assert.equal(process.argv.length, 4, 'Usage: node scripts/ci-rust-smoke.mjs <c-run> <rust-run>');
const c = resolve(process.argv[2]);
const rust = resolve(process.argv[3]);
const selected = withRust(sandboxToolchain(c), rust);
const receiptFiles = [join(c, 'result.json'), join(rust, 'result.json'), join(rust, 'hello_rust.wasm')];
const hash = path => createHash('sha256').update(readFileSync(path)).digest('hex');
const before = receiptFiles.map(hash);
function invoke(...args) {
  const r = spawnSync(process.execPath, [join(root, 'cli.mjs'), '--toolchain-root', c, '--rust-root', rust, ...args], {
    cwd: join(c, 'workspace'), env: {...process.env, PATH:'', Path:''}, encoding:'utf8', timeout:120000,
  });
  process.stdout.write(r.stdout ?? '');
  process.stderr.write(r.stderr ?? '');
  assert.ifError(r.error);
  assert.equal(r.status, 0, 'CLI failed: ' + args[0]);
  return r.stdout.trim().split(/\r?\n/);
}
const doctor = invoke('doctor');
assert.ok(doctor.includes('rustc: available (' + selected.rust.compiler + ')'));
assert.ok(doctor.includes('rustc target wasm32-wasip1: available'));
for (const tool of ['clang','clang++','wasmtime']) assert.ok(doctor.some(line => line.startsWith(tool + ': available (' + c)));
const modules = [];
for (const [file, hello] of [['hello.c','Hello from WASMUP'], ['hello_cpp.cpp','Hello from C++ WASMUP'], ['hello.rs','Hello from Rust WASMUP'], ['hello.rs','Hello from Rust WASMUP']]) {
  const output = invoke('run', join(root,file));
  assert.equal(output.length,2);
  assert.ok(output[0].startsWith('Built: '));
  assert.equal(output[1],hello);
  const module = output[0].slice(7);
  assert.match(relative(join(c,'workspace'), module), /^cli-[^\\/]+[\\/][^\\/]+\.wasm$/);
  assert.ok(!modules.includes(module), 'An earlier build was overwritten');
  modules.push(module);
  receiptFiles.push(module);
  before.push(hash(module));
  assert.deepEqual(invoke('run', module), [hello]);
}
assert.deepEqual(receiptFiles.map(hash), before);
console.log('PASS: native selected C/C++/Rust, empty PATH, preserved artifacts');
