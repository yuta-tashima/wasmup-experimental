import assert from 'node:assert/strict';
import { cpSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { main } from './cli.mjs';
import {
  buildPolyglotProject, checkPolyglotCommand, checkPolyglotLibrary, polyglotTools, readPolyglotProject,
  runPolyglotProject,
} from './polyglot-project.mjs';
import { readWasmSignatures } from './wasm-signatures.mjs';

const example = new URL('./examples/project-polyglot/', import.meta.url);
const manifestName = 'wasmup-polyglot.json';

function fixture(t) {
  const base = mkdtempSync(resolve('.polyglot-test-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const root = join(base, "source ' [&] project");
  cpSync(example, root, { recursive: true });
  const manifest = join(root, manifestName);
  const content = readFileSync(manifest, 'utf8');
  const update = (fields = {}) => writeFileSync(manifest, JSON.stringify({ ...JSON.parse(content), ...fields }));
  return { base, root, manifest, content, update };
}

test('polyglot manifest enforces its exact version, fields and i32 contracts', t => {
  const { manifest, content, update } = fixture(t);
  assert.deepEqual(readPolyglotProject(manifest).c.signature, { params: ['i32', 'i32'], results: ['i32'] });
  for (const [input, diagnostic] of [
    ['{', SyntaxError],
    ['[]', /manifest must be an object/],
    [content.replace('"version": 1', '"version": 1, "\\u0076ersion": 1'), /Duplicate manifest field: version/],
    [content.replace('"name": "add_i32"', '"name": "bad", "\\u006eame": "add_i32"'), /Duplicate manifest field: name/],
    [content.replace('"name": "add_i32"', '"alias": "add_i32", "name": "add_i32"'), /Unsupported cExport field: alias/],
    [content.replace('"name": "validate_total"', '"name": "validate_total", "extra": true'), /Unsupported rustExport field: extra/],
  ]) {
    writeFileSync(manifest, input);
    assert.throws(() => readPolyglotProject(manifest), diagnostic);
  }
  for (const [fields, diagnostic] of [
    [{ version: '1' }, /version must be 1/],
    [{ flags: [] }, /Unsupported manifest field: flags/],
    [{ commandModule: undefined }, /Missing manifest field: commandModule/],
    [{ commandModule: 'Arithmetic' }, /unique ignoring case/],
    [{ rustModule: 'validation.wasm' }, /portable artifact names/],
    [{ cModule: 'Con' }, /portable artifact names/],
    [{ cModule: 'wasi_unstable' }, /reserved WASI/],
    [{ rustModule: 'WASI_snapshot_preview1' }, /reserved WASI/],
    [{ cExport: [] }, /cExport must be an object/],
    [{ cExport: { name: 'add_i32', params: [] } }, /Missing cExport field: results/],
    [{ cExport: { name: 'a,-flag', params: [], results: [] } }, /identifier/],
    [{ cExport: { name: '_initialize', params: [], results: [] } }, /identifier/],
    [{ cExport: { name: 'add_i32', params: ['f32'], results: [] } }, /requires i32/],
    [{ cExport: { name: 'add_i32', params: 'i32', results: [] } }, /requires i32/],
    [{ cExport: { name: 'add_i32', params: [], results: ['i32', 'i32'] } }, /requires i32/],
  ]) {
    update(fields);
    assert.throws(() => readPolyglotProject(manifest), diagnostic);
  }
});

test('polyglot manifest uses exact regular source paths and standalone Go directives', t => {
  const { root, manifest, update } = fixture(t);
  mkdirSync(join(root, 'dir.c'));
  for (const [fields, diagnostic] of [
    [{ cSource: '../arithmetic.c' }, /without traversal/],
    [{ cSource: 'command/../arithmetic.c' }, /without traversal/],
    [{ cSource: resolve(root, 'arithmetic.c') }, /relative literal path/],
    [{ cSource: './arithmetic.c' }, /literal relative path segments/],
    [{ goSource: 'command//main.go' }, /literal relative path segments/],
    [{ goSource: 'command\\main.go' }, /literal relative path segments/],
    [{ cSource: 'Arithmetic.c' }, /exact spelling/],
    [{ cSource: 'dir.c' }, /file type/],
    [{ cSource: 42 }, /relative literal path/],
    [{ rustSource: 'arithmetic.c' }, /lowercase .rs file/],
    [{ goSource: 'command/MAIN.go' }, /must name main.go/],
    [{ goMod: 'command/other.mod' }, /must name go.mod/],
  ]) {
    update(fields);
    assert.throws(() => readPolyglotProject(manifest), diagnostic);
  }
  const moduleDir = join(root, 'command');
  writeFileSync(join(root, 'main.go'), 'package main\nfunc main() {}\n');
  update({ goSource: 'main.go' });
  assert.throws(() => readPolyglotProject(manifest), /must be in the same directory/);
  update();
  assert.throws(() => readPolyglotProject(join(root, 'WASMUP-polyglot.json')), /Expected a file named/);
  assert.throws(() => readPolyglotProject(manifest + '/'), /Expected a file named/);
  const mod = join(moduleDir, 'go.mod');
  writeFileSync(mod, 'module example.invalid/unit\ngo 1.27.4\nrequire example.invalid/external v1.0.0\n');
  assert.throws(() => readPolyglotProject(manifest), /Unsupported go.mod syntax/);
  writeFileSync(mod, 'module example.invalid/unit\ngo 1.27.4\n');
  writeFileSync(join(moduleDir, 'go.work'), '');
  assert.throws(() => readPolyglotProject(manifest), /Unsupported Go project path: go.work/);
});

test('polyglot manifest rejects hard links and directory symlinks or junctions', t => {
  const { root, manifest, update } = fixture(t);
  const arithmetic = join(root, 'arithmetic.c');
  const linked = join(root, 'linked.c');
  linkSync(arithmetic, linked);
  update({ cSource: 'linked.c' });
  assert.throws(() => readPolyglotProject(manifest), /no hard links/);
  rmSync(linked);
  const original = join(root, 'command');
  const moved = join(root, 'go');
  renameSync(original, moved);
  symlinkSync(moved, original, process.platform === 'win32' ? 'junction' : 'dir');
  update();
  assert.throws(() => readPolyglotProject(manifest), /redirected path/);
});

test('polyglot selection rejects an in-project workspace before building', t => {
  const { root, manifest } = fixture(t);
  const workspace = join(root, 'workspace');
  mkdirSync(workspace);
  const project = readPolyglotProject(manifest);
  assert.throws(() => polyglotTools(project, { root }), /require --rust-root and --tinygo-root/);
  assert.throws(() => polyglotTools(project, { root, rust: {}, tinygo: {} }), /workspace must be outside/);
  assert.deepEqual(readdirSync(workspace), []);
});

test('only the polyglot run-project invocation accepts a guest argument separator', t => {
  const errors = [];
  t.mock.method(console, 'error', message => errors.push(message));
  assert.equal(main(['run-project', manifestName, '--', '--rust-root']), 2);
  assert.match(errors.pop(), /requires an existing C\/C\+\+ toolchain/);
  assert.equal(main(['build-project', manifestName, '--', 'reject']), 2);
  assert.match(errors.pop(), /Usage:/);
  assert.equal(main(['run-project', 'wasmup.json', '--', 'reject']), 2);
  assert.match(errors.pop(), /Usage:/);
});

// Small core modules with independently selected types and function indices.
const header = [0, 97, 115, 109, 1, 0, 0, 0];
const i32 = 0x7f;
const i64 = 0x7e;
const vector = entries => [entries.length, ...entries.flat()];
const name = text => vector([...Buffer.from(text)]);
const section = (id, data) => [id, data.length, ...data];
const type = (params, results) => [0x60, ...vector(params), ...vector(results)];
const funcImport = (module, field, typeIndex) => [...name(module), ...name(field), 0, typeIndex];
const funcExport = (field, index) => [...name(field), 0, index];
const wasm = (...sections) => Uint8Array.from([...header, ...sections.flat()]);
const commandTypes = [type([], []), type([i32, i32], [i32]), type([i32], [i32]), type([i64], [])];
const wasiImport = funcImport('wasi_snapshot_preview1', 'ordinary_compiler_type', 3);
const cImport = funcImport('arithmetic', 'add_i32', 1);
const rustImport = funcImport('validation', 'validate_total', 2);

function command(imports = [wasiImport, cImport, rustImport], exports = [funcExport('_start', imports.length)]) {
  return wasm(section(1, vector(commandTypes)), section(2, vector(imports)),
    section(3, [1, 0]), section(7, vector(exports)), section(10, [1, 2, 0, 0x0b]));
}

function library(contract, paramType = i32) {
  const { name, signature } = contract;
  return wasm(section(1, vector([type(signature.params.map(() => paramType), [i32])])),
    section(3, [1, 0]), section(7, vector([funcExport(name, 0)])),
    section(10, [1, 4, 0, 0x41, 0, 0x0b]));
}

test('WebAssembly reader resolves imported and defined function exports with bounded decoding', () => {
  const mod = command(undefined, [funcExport('reexport', 1), funcExport('_start', 3)]);
  const { imports, exports } = readWasmSignatures(mod);
  assert.deepEqual(imports[0].signature, { params: ['i64'], results: [] });
  assert.deepEqual(exports, [
    { name: 'reexport', kind: 'function', signature: { params: ['i32', 'i32'], results: ['i32'] } },
    { name: '_start', kind: 'function', signature: { params: [], results: [] } },
  ]);
  for (const bad of [
    wasm(section(1, [1, 0x60, 1, 0x01, 0])),
    wasm(section(1, [1, 0x60, 1, i32])),
    wasm([1, 0x80, 0x80, 0x80, 0x80, 0x10]),
    mod.subarray(0, mod.length - 1),
  ]) {
    assert.throws(() => readWasmSignatures(bad), WebAssembly.CompileError);
  }
  // Non-minimal LEBs within the u32 width are legal in WebAssembly.
  assert.deepEqual(readWasmSignatures(wasm([1, 0x84, 0x80, 0x80, 0x80, 0, 1, 0x60, 0, 0])),
    { exports: [], imports: [] });
  const gcType = wasm(section(1, [1, 0x5f, 0])); // Empty struct type.
  assert.throws(() => readWasmSignatures(gcType),
    WebAssembly.validate(gcType) ? /Unsupported WebAssembly function type encoding/ : WebAssembly.CompileError);
});

test('polyglot Wasm contracts reject wrong signatures, providers and non-function imports', () => {
  const { c, rust } = readPolyglotProject(fileURLToPath(new URL(manifestName, example)));
  const libraries = [c, rust];
  checkPolyglotLibrary(library(c), c);
  checkPolyglotCommand(command(), libraries);
  assert.throws(() => checkPolyglotLibrary(library(c, i64), c), /add_i32 signature mismatch/);
  assert.throws(() => checkPolyglotLibrary(command(), c), /zero imports/);
  assert.throws(() => checkPolyglotLibrary(library(rust), c), /only function add_i32/);
  assert.throws(() => checkPolyglotCommand(command([cImport]), libraries), /Missing command imports: validation.validate_total/);
  assert.throws(() => checkPolyglotCommand(command([cImport, cImport, rustImport]), libraries), /Unexpected command import: arithmetic.add_i32/);
  assert.throws(() => checkPolyglotCommand(command([cImport, funcImport('wrong', 'validate_total', 2)]), libraries), /Unexpected command import: wrong.validate_total/);
  assert.throws(() => checkPolyglotCommand(command([cImport, funcImport('validation', 'validate_total', 1)]), libraries), /validation.validate_total signature mismatch/);
  assert.throws(() => checkPolyglotCommand(command(undefined, []), libraries), /must export the _start function/);
  assert.throws(() => checkPolyglotCommand(command(undefined, [funcExport('_start', 1)]), libraries), /_start signature mismatch/);
  const wasiMemory = [...name('wasi_snapshot_preview1'), ...name('memory'), 2, 0, 1];
  assert.throws(() => checkPolyglotCommand(command([cImport, rustImport, wasiMemory], [funcExport('_start', 2)]), libraries),
    /Non-function WebAssembly import: wasi_snapshot_preview1.memory/);
});

test('polyglot builds in fresh workspaces, validates before launch and keeps runtime flags literal', t => {
  const { base, root, manifest } = fixture(t);
  const project = readPolyglotProject(manifest);
  writeFileSync(join(root, 'command', 'extra.go'), 'ignored in staged build');
  const workspace = join(base, 'workspace');
  mkdirSync(workspace);
  const tools = { workspace, clang: 'selected-clang', linker: 'selected-ld', runtime: join(base, 'selected-wasmtime') };
  const selected = {
    rust: { compiler: 'selected-rustc' },
    tinygo: { compiler: 'selected-tinygo', root: base, goRoot: base, tinyRoot: base, wasmopt: 'selected-wasmopt' },
  };
  const artifacts = new Map([[tools.clang, library(project.c)], [selected.rust.compiler, library(project.rust)],
    [selected.tinygo.compiler, command()]]);
  const calls = [];
  const compile = (tool, args, { cwd, env, shell }) => {
    calls.push(tool);
    assert.equal(shell, false);
    const out = resolve(cwd, args[args.indexOf('-o') + 1]);
    assert.equal(dirname(out), env.TEMP);
    if (tool === selected.tinygo.compiler) {
      assert.deepEqual(readdirSync(cwd).sort(), ['go.mod', 'main.go']);
      assert.equal(env.GOWORK, 'off');
      assert.equal(env.GOPROXY, 'off');
      assert.equal(env.GOFLAGS, '-mod=readonly');
      assert.equal(dirname(env.TINYGOCACHE), env.TEMP);
    } else {
      assert.equal(args.includes(tool === tools.clang ? '--ld-path=' + tools.linker : 'linker=' + tools.linker), true);
    }
    writeFileSync(out, artifacts.get(tool));
    return { status: 0 };
  };
  const first = buildPolyglotProject(project, selected, tools, compile);
  assert.deepEqual(calls, [...artifacts.keys()]);
  const second = buildPolyglotProject(project, selected, tools, compile);
  assert.notEqual(first.workspace, second.workspace);
  artifacts.set(tools.clang, library(project.c, i64));
  assert.throws(() => buildPolyglotProject(project, selected, tools, compile), /C \(arithmetic.wasm\): add_i32 signature mismatch/);
  assert.throws(() => buildPolyglotProject(project, selected, tools, () => ({ error: new Error('spawn failed') })),
    /C \(arithmetic.wasm\): spawn failed/);
  assert.equal(readFileSync(join(root, 'command', 'extra.go'), 'utf8'), 'ignored in staged build');
  assert.deepEqual(readFileSync(join(first.workspace, 'arithmetic.wasm')), Buffer.from(library(project.c)));
  assert.equal(runPolyglotProject(second, tools.runtime, ['--toolchain-root', 'reject'], (tool, args, options) => {
    assert.equal(tool, tools.runtime);
    assert.deepEqual(args, ['run', '-C', 'cache=n', '--preload', 'arithmetic=arithmetic.wasm',
      '--preload', 'validation=validation.wasm', '--', 'command.wasm', '--toolchain-root', 'reject']);
    assert.equal(options.cwd, second.workspace);
    assert.equal(options.env, second.env);
    assert.equal(options.stdio, 'inherit');
    assert.equal(options.shell, false);
    return { status: 2 };
  }), 2);
  assert.equal(basename(second.command), second.command);
  assert.throws(() => runPolyglotProject(second, tools.runtime, [], () => ({ signal: 'SIGTERM', status: null })),
    /Wasmtime terminated by SIGTERM/);
  const error = new Error('spawn failed');
  assert.throws(() => runPolyglotProject(second, tools.runtime, [], () => ({ error, status: null })), candidate => candidate === error);
  assert.throws(() => runPolyglotProject(second, tools.runtime, [], () => ({ status: null })),
    /Wasmtime exited without a status/);
});
