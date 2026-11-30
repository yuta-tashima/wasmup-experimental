import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildCargoProject, readCargoProject } from './cargo-project.mjs';
import { main } from './cli.mjs';

const base = fileURLToPath(new URL('./.sandbox/workspace/', import.meta.url));
const example = fileURLToPath(new URL('./examples/project-rust/', import.meta.url));
const name = 'hello-project-rust';
const moduleBytes = Buffer.from('0061736d01000000', 'hex');

function fixture() {
  mkdirSync(base, { recursive: true });
  const directory = realpathSync.native(mkdtempSync(join(base, 'cargo-unit-')));
  const root = join(directory, "source ' [&]");
  cpSync(example, root, { recursive: true });
  return { directory, root, manifest: join(root, 'Cargo.toml') };
}

test('accepts the sample manifest and simple TOML comments and strings', () => {
  const { root, manifest } = fixture();
  const project = { root, manifest, name };
  assert.deepEqual(readCargoProject(manifest), project);
  writeFileSync(manifest, [
    '# comment', '[package] # comment', "name = '" + name + "'",
    'version = "0.1.0"', 'edition = "2024"', 'description = "# inside a string"',
    'build = false', '[dependencies]', '# empty',
  ].join('\r\n'));
  assert.deepEqual(readCargoProject(manifest), project);
});

test('rejects dependencies, unsupported Cargo package forms and arbitrary CLI flags', () => {
  const { root, manifest } = fixture();
  const original = readFileSync(manifest, 'utf8');
  for (const tail of [
    'foo = "1"', 'foo = { path = "../foo" }', 'foo = { git = "https://example.com/foo" }',
    '[target."cfg(unix)".dependencies]', '[dev-dependencies]', '[build-dependencies]',
    '[workspace]', '[patch.crates-io]', '[replace]', '[[bin]]', '[lib]', '[profile.dev]',
    '["dependencies"]', '[package]',
  ]) {
    writeFileSync(manifest, original + '\n' + tail + '\n');
    assert.throws(() => readCargoProject(manifest), /Unsupported Cargo.toml/, tail);
  }
  for (const field of [
    'build = "custom.rs"', 'build = true', 'workspace = "../other"', 'edition.workspace = true',
    'autobins = false', 'name = "duplicate"',
  ]) {
    writeFileSync(manifest, original.replace('[dependencies]', field + '\n[dependencies]'));
    assert.throws(() => readCargoProject(manifest), /Unsupported/, field);
  }
  for (const invalid of ['../bad', 'NUL', '']) {
    writeFileSync(manifest, original.replace(name, invalid));
    assert.throws(() => readCargoProject(manifest), /portable artifact name/);
  }
  assert.throws(() => readCargoProject(join(root, 'cargo.toml')), /named Cargo.toml/);
  for (const action of ['build-project', 'run-project']) {
    assert.equal(main([action, manifest]), 2);
    assert.equal(main([action, manifest, '--release']), 2);
  }
});

test('requires the lockfile and default entry point and rejects implicit scripts or targets', () => {
  for (const file of ['Cargo.lock', 'src/main.rs']) {
    const { root, manifest } = fixture();
    const path = join(root, file);
    renameSync(path, path + '.bak');
    assert.throws(() => readCargoProject(manifest), /existing regular file/);
    mkdirSync(path);
    assert.throws(() => readCargoProject(manifest), /existing regular file/);
  }
  for (const target of ['build.rs', 'src/lib.rs', 'src/bin/extra.rs', 'examples/demo.rs', 'tests/smoke.rs', 'benches/speed.rs']) {
    const { root, manifest } = fixture();
    const path = join(root, target);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, '');
    assert.throws(() => readCargoProject(manifest), /only the default binary and no build scripts/, target);
  }
});

test('rejects ancestor manifests and both forms of Cargo config', () => {
  const { directory, manifest } = fixture();
  writeFileSync(join(directory, 'Cargo.toml'), '[workspace]\n');
  assert.throws(() => readCargoProject(manifest), /nested under another Cargo.toml/);
  for (const [file, parent] of [['config.toml', 'root'], ['config', 'directory']]) {
    const project = fixture();
    const cargo = join(project[parent], '.cargo');
    mkdirSync(cargo);
    writeFileSync(join(cargo, file), '[build]\n');
    assert.throws(() => readCargoProject(project.manifest), /Cargo configuration is unsupported/);
  }
});

function toolFixture() {
  const { directory, root, manifest } = fixture();
  const install = join(directory, 'install');
  const workspace = join(install, 'workspace');
  const suffix = process.platform === 'win32' ? '.exe' : '';
  const bin = join(directory, 'rust', 'bin');
  const rustc = join(bin, 'rustc' + suffix);
  const cargo = join(bin, 'cargo' + suffix);
  mkdirSync(bin, { recursive: true });
  mkdirSync(workspace, { recursive: true });
  writeFileSync(rustc, '');
  writeFileSync(cargo, '');
  return { root, install, workspace, cargo, rustc, project: readCargoProject(manifest), selected: { root: install, rust: { compiler: rustc } } };
}

test('uses only selected Cargo and rustc, isolated env and fresh outputs, and validates WASM', () => {
  const { workspace, cargo, rustc, project, selected } = toolFixture();
  const artifacts = [];
  for (const bytes of [moduleBytes, moduleBytes, undefined, Buffer.from('0061736d0100000001', 'hex')]) {
    const build = () => buildCargoProject(project, selected, (cmd, args, options) => {
      assert.equal(cmd, cargo);
      const { cwd, env, shell } = options;
      assert.equal(dirname(cwd), workspace);
      assert.equal(shell, false);
      assert.deepEqual(Object.fromEntries(Object.entries(env)
        .filter(([key]) => !['SYSTEMROOT', 'WINDIR'].includes(key.toUpperCase()))), {
        PATH: '', RUSTC: rustc, CARGO_HOME: join(cwd, 'cargo-home'), TMPDIR: cwd, TMP: cwd, TEMP: cwd,
      });
      assert.deepEqual(readdirSync(env.CARGO_HOME), []);
      const targetDir = join(cwd, 'target');
      assert.deepEqual(args, [
        'build', '--manifest-path', project.manifest, '--target', 'wasm32-wasip1',
        '--locked', '--offline', '--target-dir', targetDir,
      ]);
      const debug = join(targetDir, 'wasm32-wasip1', 'debug');
      mkdirSync(debug, { recursive: true });
      if (bytes) writeFileSync(join(debug, name + '.wasm'), bytes, { flag: 'wx' });
      return { status: 0 };
    });
    if (bytes === moduleBytes) artifacts.push(build());
    else assert.throws(build, /did not produce a valid WebAssembly module/);
  }
  assert.equal(buildCargoProject(project, selected, () => ({ status: 101 })), 101);
  assert.equal(new Set(artifacts).size, 2);
  for (const artifact of artifacts) assert.deepEqual(readFileSync(artifact), moduleBytes);
  assert.equal(readdirSync(workspace).length, 5);
});

test('refuses missing Cargo, build-ancestor config and output in the source tree before spawning', () => {
  const neverSpawn = () => assert.fail('invoked Cargo');
  const { root, install, workspace, cargo, project, selected } = toolFixture();
  renameSync(cargo, cargo + '.bak');
  assert.throws(() => buildCargoProject(project, selected, neverSpawn), /Selected Cargo.*regular file/);
  renameSync(cargo + '.bak', cargo);
  mkdirSync(join(install, '.cargo'));
  writeFileSync(join(install, '.cargo', 'config'), '');
  assert.throws(() => buildCargoProject(project, selected, neverSpawn), /Cargo configuration is unsupported/);
  assert.deepEqual(readdirSync(workspace), []);
  mkdirSync(join(root, 'workspace'));
  assert.throws(() => buildCargoProject(project, { ...selected, root }, neverSpawn), /outside the Cargo source project/);
  assert.deepEqual(readdirSync(join(root, 'workspace')), []);
});
