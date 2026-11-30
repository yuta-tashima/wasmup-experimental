import test from 'node:test';
import assert from 'node:assert/strict';
import { linkSync, mkdirSync, mkdtempSync, realpathSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { main } from './cli.mjs';
import { buildProject, readProjectManifest } from './project-build.mjs';

const base = fileURLToPath(new URL('./.sandbox/workspace/', import.meta.url));
const valid = { version: 1, name: 'hello-project', language: 'c', sources: ['src/main.c'] };

function fixture() {
  mkdirSync(base, { recursive: true });
  const directory = realpathSync.native(mkdtempSync(join(base, 'project-unit-')));
  const root = join(directory, "project ' [literal]");
  mkdirSync(join(root, 'src'), { recursive: true });
  mkdirSync(join(root, 'include'));
  for (const source of ['main.c', 'part.c', 'bad.cpp']) writeFileSync(join(root, 'src', source), '');
  const file = join(root, 'wasmup.json');
  const write = (data = valid) => writeFileSync(file, JSON.stringify(data));
  write();
  return { directory, root, file, write };
}

test('resolves literal manifest paths relative to the manifest and defaults includeDirs', () => {
  const { root, file, write } = fixture();
  assert.deepEqual(readProjectManifest(file), {
    root, name: valid.name, language: 'c', sources: [join(root, 'src', 'main.c')], includeDirs: [],
  });
  const literal = "@part ' [literal].c";
  writeFileSync(join(root, 'src', literal), '');
  write({ ...valid, sources: ['src\\main.c', 'src/' + literal], includeDirs: ['.', 'include'] });
  assert.deepEqual(readProjectManifest(file), {
    root, name: valid.name, language: 'c',
    sources: [join(root, 'src', 'main.c'), join(root, 'src', literal)],
    includeDirs: [root, join(root, 'include')],
  });
});

test('rejects malformed manifests and fields outside the v1 schema', () => {
  const { file, write } = fixture();
  for (const [change, expected] of [
    [{ version: '1' }, /version/], [{ version: 2 }, /version/], [{ name: '../output' }, /name/],
    [{ name: 'NUL' }, /name/], [{ name: '' }, /name/], [{ language: 'c++' }, /language/],
    [{ sources: [] }, /nonempty/], [{ sources: 'src/main.c' }, /nonempty/],
    [{ includeDirs: null }, /array/], [{ includeDirs: 'include' }, /array/],
    [{ flags: ['-o', 'outside.wasm'] }, /Unsupported manifest field: flags/],
    [{ compiler: 'clang' }, /Unsupported manifest field: compiler/],
  ]) {
    write({ ...valid, ...change });
    assert.throws(() => readProjectManifest(file), expected);
  }
  for (const data of [null, [], 'hello']) {
    write(data);
    assert.throws(() => readProjectManifest(file), /JSON object/);
  }
  writeFileSync(file, '{"version":');
  assert.throws(() => readProjectManifest(file), SyntaxError);
  writeFileSync(file, '{"sources": [], "\\u0073ources": ["src/main.c"]}');
  assert.throws(() => readProjectManifest(file), /Duplicate manifest field: sources/);
  assert.throws(() => readProjectManifest(join(dirname(file), 'other.json')), /named wasmup.json/);
});

test('rejects mixed languages, duplicate sources and invalid paths', () => {
  const { root, file, write } = fixture();
  for (const [sources, expected] of [
    [['src/main.c', 'src/bad.cpp'], /must name a \.c file/],
    [['src/*.c'], /relative literal path/],
    [['src/../src/main.c'], /traversal/], [['src\\..\\src\\main.c'], /traversal/],
    [[join(root, 'src', 'main.c')], /relative literal path/],
    [['/tmp/main.c'], /relative literal path/], [['C:src/main.c'], /relative literal path/],
    [['\\\\host\\share\\main.c'], /relative literal path/],
    [['src/missing.c'], /cannot be resolved/], [[null], /must name a \.c file/],
    [['src/main.c', 'src/./main.c'], /Duplicate source/],
  ]) {
    write({ ...valid, sources });
    assert.throws(() => readProjectManifest(file), expected);
  }
  mkdirSync(join(root, 'src', 'directory.c'));
  write({ ...valid, sources: ['src/directory.c'] });
  assert.throws(() => readProjectManifest(file), /regular \.c file/);
  linkSync(join(root, 'src', 'main.c'), join(root, 'src', 'alias.c'));
  write({ ...valid, sources: ['src/main.c', 'src/alias.c'] });
  assert.throws(() => readProjectManifest(file), /Duplicate source/);
  for (const path of ['../', resolve(root, 'include'), 'src/main.c', false]) {
    write({ ...valid, includeDirs: [path] });
    assert.throws(() => readProjectManifest(file), /includeDirs\[0\]/);
  }
});

test('rejects source and include directory redirects outside the manifest directory', () => {
  const { directory, root, file, write } = fixture();
  const outside = join(directory, 'outside');
  mkdirSync(outside);
  writeFileSync(join(outside, 'external.c'), '');
  symlinkSync(outside, join(root, 'external'), process.platform === 'win32' ? 'junction' : 'dir');
  write({ ...valid, sources: ['external/external.c'] });
  assert.throws(() => readProjectManifest(file), /sources\[0\] escapes/);
  write({ ...valid, includeDirs: ['external'] });
  assert.throws(() => readProjectManifest(file), /includeDirs\[0\] escapes/);
});

test('project commands require a selection and reject extra arguments', () => {
  for (const action of ['build-project', 'run-project']) {
    assert.equal(main([action, 'wasmup.json']), 2);
    assert.equal(main([action]), 2);
    assert.equal(main([action, 'wasmup.json', '--flags']), 2);
  }
});

test('build invokes the selected tools with fixed arguments and verifies compiler output', () => {
  const { directory, root, file, write } = fixture();
  write({ ...valid, includeDirs: ['include'] });
  const project = readProjectManifest(file);
  const sdkRoot = join(directory, 'sdk');
  const compiler = join(sdkRoot, 'bin', 'clang');
  const linker = join(sdkRoot, 'bin', 'wasm-ld');
  const sysroot = join(sdkRoot, 'share', 'wasi-sysroot');
  const workspace = join(directory, 'workspace');
  mkdirSync(dirname(compiler), { recursive: true });
  mkdirSync(sysroot, { recursive: true });
  writeFileSync(compiler, '');
  writeFileSync(linker, '');
  symlinkSync(root, workspace, process.platform === 'win32' ? 'junction' : 'dir');
  const selected = { root: directory, sdkRoot };
  assert.throws(() => buildProject(project, selected, compiler, () => assert.fail('invoked compiler')), /regular directory/);
  const local = join(directory, 'local');
  mkdirSync(join(local, 'workspace'), { recursive: true });
  selected.root = local;

  const invalid = Buffer.from('0061736d0100000001', 'hex');
  const validModule = invalid.subarray(0, 8);
  for (const bytes of [undefined, invalid, validModule]) {
    const build = () => buildProject(project, selected, compiler, (cmd, args, options) => {
      assert.equal(cmd, compiler);
      assert.equal(options.shell, false);
      assert.equal(options.env.TMPDIR, options.cwd);
      assert.equal(dirname(options.cwd), join(local, 'workspace'));
      const out = join(options.cwd, valid.name + '.wasm');
      assert.deepEqual(args, [
        '--no-default-config', '--target=wasm32-wasip1', '--sysroot=' + sysroot, '-fuse-ld=' + linker,
        '-I', join(root, 'include'), join(root, 'src', 'main.c'), '-o', out,
      ]);
      if (bytes) writeFileSync(out, bytes);
      return { status: 0 };
    });
    if (bytes === validModule) assert.match(build(), /hello-project\.wasm$/);
    else assert.throws(build, /did not produce a valid WebAssembly module/);
  }
  assert.equal(readdirSync(join(local, 'workspace')).length, 3);
});
