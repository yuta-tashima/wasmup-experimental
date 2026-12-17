import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { main } from './cli.mjs';
import { buildTinyGoProject, readTinyGoProject } from './tinygo-project.mjs';

const base = fileURLToPath(new URL('./.sandbox/workspace/', import.meta.url));
const valid = 'module example.com/hello-project-go\n\ngo 1.24.0\n';
const wasm = Buffer.from('0061736d01000000', 'hex');

function fixture() {
  mkdirSync(base, { recursive: true });
  const directory = realpathSync.native(mkdtempSync(join(base, 'tinygo-unit-')));
  const root = join(directory, "source ' [&]");
  mkdirSync(root);
  const manifest = join(root, 'go.mod');
  writeFileSync(manifest, valid);
  return { directory, root, manifest };
}

test('accepts a literal go.mod path with two directives and line comments', () => {
  const { root, manifest } = fixture();
  writeFileSync(manifest, '// Go module\r\n module\texample.com/hello-project-go/v2 // comment\r\n\r\n go 1.24\t// comment\r\n');
  assert.deepEqual(readTinyGoProject(manifest), { root });
  assert.throws(() => readTinyGoProject(root), /named go.mod/);
  assert.throws(() => readTinyGoProject(join(root, 'Go.mod')), /named go.mod/);
});

test('rejects unsupported, missing and repeated go.mod directives', () => {
  const { manifest } = fixture();
  for (const directive of [
    'require example.com/dep v1.0.0', 'require (\n)', 'replace example.com/dep => ../dep',
    'exclude example.com/dep v1.0.0', 'toolchain go1.27.4', 'workspace ../other',
    'use ./other', 'retract v1.0.0', 'godebug default=go1.24', 'tool example.com/tool',
    'module "quoted"', 'module ../external', 'module x//bad', 'go 1.24rc1', 'go 1.24 extra',
  ]) {
    writeFileSync(manifest, valid + directive + '\n');
    assert.throws(() => readTinyGoProject(manifest), /Unsupported go.mod syntax at line 4/, directive);
  }
  for (const directive of ['module example.com/other', 'go 1.25']) {
    writeFileSync(manifest, valid + directive + '\n');
    assert.throws(() => readTinyGoProject(manifest), /Duplicate go.mod directive/);
    writeFileSync(manifest, directive + '\n');
    assert.throws(() => readTinyGoProject(manifest), /requires module and go directives/);
  }
});

test('rejects dependency and workspace files and requires an explicit selected manifest', () => {
  for (const path of ['go.sum', 'vendor', 'go.work', 'go.work.sum']) {
    const { root, manifest } = fixture();
    if (path === 'vendor') mkdirSync(join(root, path));
    else writeFileSync(join(root, path), '');
    assert.throws(() => readTinyGoProject(manifest), { message: 'Unsupported Go project path: ' + path });
  }
  const { root, manifest } = fixture();
  mkdirSync(join(root, 'other', 'go.mod'), { recursive: true });
  assert.throws(() => readTinyGoProject(join(root, 'other', 'go.mod')), /existing regular file/);
  for (const action of ['build-project', 'run-project']) {
    assert.equal(main([action, manifest]), 2);
    assert.equal(main([action, manifest, '-tags=extra']), 2);
  }
});

test('uses the selected TinyGo and offline environment with unique validated outputs', () => {
  const { directory, root, manifest } = fixture();
  const workspace = join(directory, 'workspace');
  const tinyRoot = join(directory, 'tinygo');
  const goRoot = join(directory, 'go');
  const compiler = join(tinyRoot, 'bin', 'tinygo');
  const wasmopt = join(directory, 'binaryen', 'bin', 'wasm-opt');
  mkdirSync(workspace);
  const tinygo = { root: directory, tinyRoot, goRoot, compiler, wasmopt };
  const selected = { root: directory, tinygo };
  const project = readTinyGoProject(manifest);
  const artifacts = [];
  for (const bytes of [wasm, wasm, undefined, Buffer.from('bad output')]) {
    const build = () => buildTinyGoProject(project, selected, (command, args, { cwd, env, shell }) => {
      assert.equal(command, compiler);
      assert.equal(cwd, root);
      assert.equal(shell, false);
      const out = args[args.indexOf('-o') + 1];
      const buildDir = dirname(out);
      assert.deepEqual(args, ['build', '-target=wasi', '-no-debug', '-trimpath', '-buildvcs=false', '-o', join(buildDir, 'main.wasm'), '.']);
      assert.equal(dirname(buildDir), workspace);
      assert.match(buildDir.slice(workspace.length + 1), /^project-/);
      assert.equal(env.PATH.split(delimiter)[0], join(goRoot, 'bin'));
      for (const [key, expected] of Object.entries({
        GOROOT: goRoot, TINYGOROOT: tinyRoot, WASMOPT: wasmopt,
        GOPATH: join(directory, 'gopath'), GOCACHE: join(directory, 'gocache'), GOMODCACHE: join(directory, 'gomodcache'),
        GOENV: 'off', GO111MODULE: 'on', GOFLAGS: '-mod=readonly', GOVCS: '*:off',
        GOPROXY: 'off', GOSUMDB: 'off', GOTOOLCHAIN: 'local', GOWORK: 'off', CGO_ENABLED: '0',
        TMP: buildDir, TEMP: buildDir, TMPDIR: buildDir,
      })) assert.equal(env[key], expected, key);
      if (bytes) writeFileSync(out, bytes, { flag: 'wx' });
      return { status: 0 };
    });
    if (bytes === wasm) artifacts.push(build());
    else assert.throws(build, /did not produce a valid WebAssembly module/);
  }
  assert.equal(buildTinyGoProject(project, selected, () => ({ status: 7 })), 7);
  assert.equal(new Set(artifacts).size, 2);
  for (const artifact of artifacts) assert.deepEqual(readFileSync(artifact), wasm);
  assert.equal(readFileSync(manifest, 'utf8'), valid);
  assert.deepEqual(readdirSync(root), ['go.mod']);

  mkdirSync(join(root, 'workspace'));
  const neverSpawn = () => assert.fail('invoked TinyGo');
  for (const invalid of [{ ...selected, root }, { ...selected, tinygo: { ...tinygo, root } }]) {
    assert.throws(() => buildTinyGoProject(project, invalid, neverSpawn), /outside the Go source project/);
  }
  assert.deepEqual(readdirSync(join(root, 'workspace')), []);
});
