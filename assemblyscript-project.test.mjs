import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildAssemblyScriptProject, readAssemblyScriptProject } from './assemblyscript-project.mjs';
import { main } from './cli.mjs';

const checkout = realpathSync.native(fileURLToPath(new URL('.', import.meta.url)));
const valid = { version: 1, entry: "assembly [&]/entry ' [literal].ts" };
// One empty _start function and one exported memory.
const wasm = Buffer.from('0061736d01000000010401600000030201000503010001071302066d656d6f72790200065f737461727400000a040102000b', 'hex');

function fixture(t) {
  const directory = mkdtempSync(join(checkout, "wasmup AS project fixture ' [&]-"));
  const source = join(directory, 'source');
  const manifest = join(source, 'wasmup-as.json');
  const entry = join(source, valid.entry);
  const workspace = join(directory, 'workspace');
  const compiler = join(directory, 'selected asc.js');
  t.after(() => {
    assert.equal(dirname(realpathSync.native(directory)), checkout);
    rmSync(directory, { recursive: true });
  });
  mkdirSync(dirname(entry), { recursive: true });
  mkdirSync(workspace);
  writeFileSync(entry, 'import "./message";\n');
  writeFileSync(join(dirname(entry), 'message.ts'), 'export function message(): i32 { return 1; }\n');
  const write = value => writeFileSync(manifest, typeof value === 'string' ? value : JSON.stringify(value));
  write(valid);
  return { directory, source, manifest, entry, workspace, compiler, write };
}

test('requires an explicit regular wasmup-as.json and a literal AssemblyScript entry', t => {
  const { source, manifest, entry, write } = fixture(t);
  const example = join(checkout, 'examples', 'project-as');
  assert.deepEqual(readAssemblyScriptProject(join(example, 'wasmup-as.json')),
    { root: example, entry: join(example, 'assembly', 'main.ts') });
  const expected = { root: source, entry };
  assert.deepEqual(readAssemblyScriptProject(manifest), expected);
  assert.deepEqual(readAssemblyScriptProject(relative(process.cwd(), manifest)), expected);
  write('\uFEFF' + JSON.stringify({ ...valid, entry: valid.entry.replace('/', '\\') }));
  assert.deepEqual(readAssemblyScriptProject(manifest), expected);
  for (const input of [source, manifest + sep, manifest + sep + '.', join(source, 'Wasmup-as.json')]) {
    assert.throws(() => readAssemblyScriptProject(input), /Expected a file named wasmup-as.json/);
  }
  const renamed = join(source, 'asconfig.json');
  renameSync(manifest, renamed);
  assert.throws(() => readAssemblyScriptProject(renamed), /Expected a file named/);
  assert.throws(() => readAssemblyScriptProject(manifest), { code: 'ENOENT' });
  mkdirSync(manifest);
  assert.throws(() => readAssemblyScriptProject(manifest), /Unexpected file type/);
});

test('rejects malformed manifests, unsupported fields and invalid paths before output', t => {
  const { manifest, source, workspace, entry, write } = fixture(t);
  for (const [value, message] of [
    ['{', SyntaxError], ['[]', /JSON object/], ['null', /JSON object/],
    [{}, /version must be 1/], [{ ...valid, version: 2 }, /version must be 1/],
    [{ ...valid, version: '1' }, /version must be 1/], [{ version: 1 }, /relative literal path/],
    ['{"version":2,"version":1,"entry":"main.ts"}', /Duplicate manifest field: version/],
    ['{"version":1,"entry":"first.ts","entr\\u0079":"main.ts"}', /Duplicate manifest field: entry/],
    ...['config', 'transform', 'dependencies', 'compilerOptions', '__proto__'].map(field => [
      { ...valid, [field]: [] }, /Unsupported manifest field/,
    ]),
  ]) {
    write(value);
    assert.throws(() => readAssemblyScriptProject(manifest), message);
  }
  writeFileSync(manifest, Buffer.from([0xff]));
  assert.throws(() => readAssemblyScriptProject(manifest), TypeError);
  for (const badEntry of [
    null, ['main.ts'], '', entry, '/main.ts', '\\main.ts', '\\\\host\\share\\main.ts', 'C:main.ts', 'C:\\main.ts',
    '../main.ts', 'assembly/../main.ts', 'assembly\\..\\main.ts', 'assembly/*.ts', 'assembly/a?.ts',
    'assembly/NUL.ts', 'assembly./main.ts', 'assembly /main.ts', 'assembly/entry\u0000.ts',
  ]) {
    write({ ...valid, entry: badEntry });
    assert.throws(() => readAssemblyScriptProject(manifest), /relative literal path without traversal/);
  }
  for (const badEntry of ['main.TS', 'main.js', 'main.ts/', 'main.ts/.']) {
    write({ ...valid, entry: badEntry });
    assert.throws(() => readAssemblyScriptProject(manifest), /must name a .ts file/);
  }
  write({ ...valid, entry: 'missing.ts' });
  assert.throws(() => readAssemblyScriptProject(manifest), { code: 'ENOENT' });
  mkdirSync(join(source, 'directory.ts'));
  write({ ...valid, entry: 'directory.ts' });
  assert.throws(() => readAssemblyScriptProject(manifest), /Unexpected file type/);
  assert.deepEqual(readdirSync(workspace), []);
});

test('rejects linked manifest and entry ancestors, including links inside the source', t => {
  const { directory, source, manifest, workspace, entry, write } = fixture(t);
  const alias = join(directory, 'alias');
  const linkType = process.platform === 'win32' ? 'junction' : 'dir';
  try { symlinkSync(source, alias, linkType); }
  catch (error) {
    if (error.code !== 'EPERM') throw error;
    t.skip('creating a fixture directory link failed with EPERM');
    return;
  }
  assert.throws(() => readAssemblyScriptProject(join(alias, 'wasmup-as.json')), /redirected/i);
  symlinkSync(dirname(entry), join(source, 'linked-assembly'), linkType);
  write({ ...valid, entry: valid.entry.replace('assembly [&]', 'linked-assembly') });
  assert.throws(() => readAssemblyScriptProject(manifest), /redirected/i);
  symlinkSync(workspace, join(source, 'outside'), linkType);
  writeFileSync(join(workspace, 'entry.ts'), '');
  write({ ...valid, entry: 'outside/entry.ts' });
  assert.throws(() => readAssemblyScriptProject(manifest), /redirected/i);
});

test('rejects linked manifest and entry files', t => {
  const { source, manifest, entry, write } = fixture(t);
  const alias = join(source, 'linked.ts');
  try { symlinkSync(entry, alias, 'file'); }
  catch (error) {
    if (error.code !== 'EPERM') throw error;
    t.skip('creating a fixture file link failed with EPERM');
    return;
  }
  write({ ...valid, entry: 'linked.ts' });
  assert.throws(() => readAssemblyScriptProject(manifest), /redirected/i);
  const original = join(source, 'original.json');
  renameSync(manifest, original);
  symlinkSync(original, manifest, 'file');
  assert.throws(() => readAssemblyScriptProject(manifest), /redirected/i);
});

test('AssemblyScript project commands require explicit core and AS selections and a single manifest', t => {
  const { directory, manifest, workspace } = fixture(t);
  const as = ['--as-root', directory];
  for (const action of ['build-project', 'run-project']) {
    for (const args of [[action, manifest], [...as, action, manifest], [action, manifest, '--as-root'],
      [...as, ...as, action, manifest], [...as, action, manifest, '--transform'], [...as, action, 'asconfig.json']]) {
      assert.equal(main(args), 2);
    }
  }
  assert.deepEqual(readdirSync(workspace), []);
});

const nativeCoreHost = /^(win32|linux|darwin)\/(x64|arm64)$/.test(process.platform + '/' + process.arch);
test('project commands reject missing and invalid AS selections with a valid core receipt', { skip: !nativeCoreHost }, t => {
  const { directory, manifest, workspace } = fixture(t);
  const windows = process.platform === 'win32';
  const platform = windows ? (process.arch === 'arm64' ? 'windows-arm64' : undefined) :
    (process.platform === 'darwin' ? 'macos-' : 'linux-') + process.arch;
  const root = directory;
  const pinsFile = platform ? 'official-pins-' + platform + '.json' : 'official-pins.json';
  const { assets } = JSON.parse(readFileSync(join(checkout, 'scripts', pinsFile), 'utf8'));
  const [sdk, runtime] = assets.map(({ name, directory, archive }) =>
    join(root, 'tools', name, directory ?? archive.replace(/\.(tar\.gz|zip)$/, '')));
  const exe = windows ? '.exe' : '';
  for (const tool of [join(sdk, 'bin', 'clang' + exe), join(sdk, 'bin', 'clang++' + exe), join(runtime, 'wasmtime' + exe)]) {
    mkdirSync(dirname(tool), { recursive: true });
    writeFileSync(tool, '', { mode: 0o755 });
  }
  mkdirSync(join(sdk, 'share', 'wasi-sysroot'), { recursive: true });
  writeFileSync(join(root, 'result.json'), JSON.stringify({
    status: 'PASS', run: root, platform, output: ['Hello from WASMUP'], cppOutput: ['Hello from C++ WASMUP'],
    assets: assets.map(({ archive, sha256 }) => ({ archive, sha256, entries: 1 })),
  }));
  const selection = join(root, 'selection.json');
  writeFileSync(selection, JSON.stringify({ version: 1, toolchainRoot: root }));
  const invalidAs = join(root, 'invalid-as');
  mkdirSync(invalidAs);
  writeFileSync(join(invalidAs, 'result.json'), '{"status":"FAIL"}');
  const error = t.mock.method(console, 'error', () => {});
  for (const core of [['--toolchain-root', root], ['--selection-file', selection]]) {
    assert.equal(main([...core, 'build-project', manifest]), 2);
    assert.match(error.mock.calls.at(-1).arguments[0], /wasmup-as\.json requires --as-root/);
    assert.equal(main([...core, '--as-root', invalidAs, 'run-project', manifest]), 2);
    assert.match(error.mock.calls.at(-1).arguments[0], /Invalid --as-root/);
  }
  assert.deepEqual(readdirSync(workspace), []);
});

test('builds projects using the shared compiler with a fresh fixed output and empty configuration', t => {
  const { source, manifest, workspace, compiler, entry } = fixture(t);
  const project = readAssemblyScriptProject(manifest);
  const config = join(source, 'asconfig.json');
  const sourceWasm = join(source, 'main.wasm');
  writeFileSync(config, 'invalid source-side configuration');
  writeFileSync(sourceWasm, 'prior source-side output');
  const snapshot = () => [readdirSync(source).sort(), readdirSync(dirname(entry)).sort(),
    ...[manifest, entry, join(dirname(entry), 'message.ts'), config, sourceWasm].map(file => readFileSync(file))];
  const before = snapshot();
  const as = { workspace, compiler };
  const build = () => buildAssemblyScriptProject(project, as, (command, args, { cwd, env, shell, stdio }) => {
    const out = join(cwd, 'main.wasm');
    const explicitConfig = join(cwd, 'asconfig.json');
    assert.equal(command, process.execPath);
    assert.deepEqual(args, [
      compiler, entry, '--outFile', out, '--config', explicitConfig, '--runtime', 'stub', '--use', 'abort=', '--exportStart', '_start',
    ]);
    assert.equal(dirname(cwd), workspace);
    assert.match(relative(workspace, cwd), /^project-as-[^\\/]+$/);
    assert.equal(shell, false);
    assert.deepEqual(stdio, ['ignore', 'inherit', 'inherit']);
    assert.equal(env.PATH, '');
    assert.equal(env.HOME, join(cwd, 'home'));
    assert.equal(env.TMPDIR, join(cwd, 'tmp'));
    assert.ok(!Object.keys(env).some(key => /^(node|npm|wasmtime)/i.test(key)));
    assert.equal(readFileSync(explicitConfig, 'utf8'), '{}\n');
    writeFileSync(out, wasm, { flag: 'wx' });
    return { status: 0 };
  });
  const first = build().moduleFile;
  const second = build().moduleFile;
  assert.notEqual(first, second);
  assert.equal(buildAssemblyScriptProject(project, as, () => ({ status: 7 })).moduleFile, 7);
  assert.throws(() => buildAssemblyScriptProject(project, as, () => ({ status: 0 })), /regular AssemblyScript WebAssembly output/);
  for (const artifact of [first, second]) assert.deepEqual(readFileSync(artifact), wasm);
  assert.deepEqual(snapshot(), before);
});

test('rejects a workspace inside the project or a missing workspace before spawning', t => {
  const { source, manifest, workspace, compiler } = fixture(t);
  const project = readAssemblyScriptProject(manifest);
  const nested = join(source, 'workspace');
  mkdirSync(nested);
  const spawn = () => assert.fail('compiler must not run');
  for (const invalid of [source, nested]) {
    assert.throws(() => buildAssemblyScriptProject(project, { workspace: invalid, compiler }, spawn),
      /workspace must be outside the AssemblyScript source project/);
  }
  assert.throws(() => buildAssemblyScriptProject(project, { workspace: join(source, 'missing'), compiler }, spawn),
    { code: 'ENOENT' });
  assert.deepEqual(readdirSync(nested), []);
  assert.deepEqual(readdirSync(workspace), []);
});
