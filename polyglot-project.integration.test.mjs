import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync,
} from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { sandboxToolchain, withRust, withTinyGo } from './sandbox-toolchain.mjs';

const checkout = realpathSync.native(fileURLToPath(new URL('.', import.meta.url)));
const variables = ['WASMUP_TEST_TOOLCHAIN_ROOT', 'WASMUP_TEST_RUST_ROOT', 'WASMUP_TEST_TINYGO_ROOT'];
const receipts = variables.map(key => process.env[key]);
const skip = receipts.every(Boolean) ? false : 'set ' + variables.join(', ') + ' explicitly';

function snapshot(directory) {
  return readdirSync(directory, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(item => {
      const path = join(directory, item.name);
      return [item.name, item.isDirectory() ? snapshot(path) : readFileSync(path)];
    });
}

test('native polyglot build and linked runs preserve the source and earlier artifacts', { skip }, t => {
  const [toolchainRoot, rustRoot, tinygoRoot] = receipts.map(root => resolve(root));
  const selected = withTinyGo(withRust(sandboxToolchain(toolchainRoot), rustRoot), tinygoRoot);
  const workspace = realpathSync.native(join(selected.root, 'workspace'));
  const projectDirs = () => readdirSync(workspace).filter(name => name.startsWith('project-polyglot-')).sort();
  const installedFiles = [toolchainRoot, rustRoot, tinygoRoot].map(root => join(root, 'result.json'));
  const installed = installedFiles.map(file => readFileSync(file));
  const cwd = mkdtempSync(join(checkout, 'polyglot-integration-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const project = join(cwd, "project ' [literal] & sources");
  cpSync(join(checkout, 'examples', 'project-polyglot'), project, { recursive: true });
  const manifest = join(project, 'wasmup-polyglot.json');
  const data = JSON.parse(readFileSync(manifest, 'utf8'));
  const cDir = "C files ' [&]";
  mkdirSync(join(project, cDir));
  renameSync(join(project, data.cSource), join(project, cDir, data.cSource));
  data.cSource = cDir + '/' + data.cSource;
  const manifestText = JSON.stringify(data);
  writeFileSync(manifest, manifestText);
  writeFileSync(join(project, 'command', 'ignored.go'), 'invalid source that must stay outside the staged module');
  writeFileSync(join(project, 'command.wasm'), 'pre-existing source-side output');
  const original = snapshot(project);

  const selection = join(cwd, 'selection.json');
  writeFileSync(selection, JSON.stringify({ version: 1, toolchainRoot, rustRoot, tinygoRoot }));
  const core = ['--toolchain-root', toolchainRoot];
  const direct = [...core, '--rust-root', rustRoot, '--tinygo-root', tinygoRoot];
  const saved = ['--selection-file', selection];
  const input = relative(cwd, manifest);
  const invoke = (...args) => {
    const result = spawnSync(process.execPath, [join(checkout, 'cli.mjs'), ...args], {
      cwd, encoding: 'utf8', shell: false, timeout: 240000,
    });
    assert.ifError(result.error);
    return result;
  };

  const before = projectDirs();
  for (const [args, diagnostic] of [
    [[...core, 'build-project', input], /Invalid polyglot selection/],
    [[...direct, 'build-project', input, '--', 'reject'], /Usage:/],
    [[...saved, 'run-project', input, 'reject'], /append -- <guest args>/],
  ]) {
    const result = invoke(...args);
    assert.equal(result.status, 2, result.stderr);
    assert.match(result.stderr, diagnostic);
    assert.equal(result.stdout, '');
  }
  const duplicate = manifestText.replace('"name":"add_i32"', '"name":"wrong","name":"add_i32"');
  writeFileSync(manifest, duplicate);
  const invalid = invoke(...saved, 'run-project', input);
  assert.equal(invalid.status, 2, invalid.stderr);
  assert.match(invalid.stderr, /Duplicate manifest field: name/);
  assert.equal(invalid.stdout, '');
  writeFileSync(manifest, manifestText);
  assert.deepEqual(projectDirs(), before);
  assert.deepEqual(snapshot(project), original);

  const artifacts = new Map();
  for (const [args, status, expectedGuest] of [
    [[...direct, 'build-project', input], 0, []],
    [[...saved, 'run-project', input], 0, ['accepted: 19 + 23 = 42']],
    [[...direct, 'run-project', input, '--', 'reject'], 2, ['rejected: 19 + -23 = -4']],
  ]) {
    const result = invoke(...args);
    assert.equal(result.status, status, result.stderr + result.stdout);
    const [c, rust, command, ...guest] = result.stdout.trimEnd().split(/\r?\n/);
    assert.deepEqual(guest, expectedGuest);
    const buildDirs = new Set();
    for (const [line, prefix, file] of [
      [c, 'Built library arithmetic: ', 'arithmetic.wasm'],
      [rust, 'Built library validation: ', 'validation.wasm'],
      [command, 'Built command: ', 'command.wasm'],
    ]) {
      assert.ok(line?.startsWith(prefix), result.stdout);
      const artifact = line.slice(prefix.length);
      const buildDir = dirname(artifact);
      assert.equal(basename(artifact), file);
      assert.equal(dirname(buildDir), workspace);
      assert.match(basename(buildDir), /^project-polyglot-.+/);
      assert.ok(!artifacts.has(artifact), 'previous artifact was reused');
      const bytes = readFileSync(artifact);
      assert.ok(WebAssembly.validate(bytes));
      artifacts.set(artifact, bytes);
      buildDirs.add(buildDir);
    }
    assert.equal(buildDirs.size, 1);
    assert.deepEqual(snapshot(project), original);
  }

  writeFileSync(manifest, JSON.stringify({ ...data, cExport: { ...data.cExport, params: ['i32'] } }));
  const mismatched = snapshot(project);
  const failed = invoke(...saved, 'run-project', input);
  assert.equal(failed.status, 1, failed.stderr);
  assert.match(failed.stderr, /Polyglot build failed: C .*add_i32 signature mismatch/);
  assert.equal(failed.stdout, '');
  assert.deepEqual(snapshot(project), mismatched);
  writeFileSync(manifest, manifestText);
  assert.deepEqual(snapshot(project), original);
  for (const [artifact, bytes] of artifacts) assert.deepEqual(readFileSync(artifact), bytes);
  assert.deepEqual(installedFiles.map(file => readFileSync(file)), installed);
});
