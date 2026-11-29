import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const script = join(root, 'scripts', 'sandbox-bootstrap.ps1');
const powershell = process.platform === 'win32'
  ? join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  : null;
const abcSha256 = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';
const emptySha256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
const pins = JSON.parse(readFileSync(join(root, 'scripts', 'official-pins.json'), 'utf8'));

function invoke(args) {
  const result = spawnSync(powershell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-File', script, ...args], {
    cwd: root, encoding: 'utf8', timeout: 30000,
  });
  assert.ifError(result.error);
  assert.equal(result.signal, null);
  return result;
}

test('read-only archive verification with Windows PowerShell 5.1', { skip: !powershell }, async (t) => {
  const version = spawnSync(powershell, ['-NoProfile', '-NonInteractive', '-Command', '$PSVersionTable.PSVersion.ToString()'], { encoding: 'utf8' });
  assert.equal(version.status, 0, version.stderr);
  assert.match(version.stdout.trim(), /^5\.1\./);

  // All fixtures stay in a unique workspace directory and are deliberately retained.
  // Reject redirected ancestors before creating anything.
  let parent = realpathSync(root);
  for (const segment of ['.sandbox', 'workspace']) {
    parent = join(parent, segment);
    try {
      const info = lstatSync(parent);
      assert.equal(info.isSymbolicLink(), false, 'fixture ancestor must not redirect');
      assert.equal(info.isDirectory(), true);
      assert.equal(realpathSync(parent).toLowerCase(), parent.toLowerCase());
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      mkdirSync(parent);
    }
  }
  const fixtures = join(parent, 'sha256-test-' + randomUUID());
  mkdirSync(fixtures);
  const archive = join(fixtures, 'archive [literal] with spaces.zip');
  const empty = join(fixtures, 'empty.tar.gz');
  writeFileSync(archive, 'abc', { flag: 'wx' });
  writeFileSync(empty, '', { flag: 'wx' });
  const before = [archive, empty].map(path => ({ path, bytes: readFileSync(path), mtimeMs: statSync(path).mtimeMs }));
  t.diagnostic('Retained fixtures: ' + fixtures);

  function verify(path = archive, hash = abcSha256) {
    return invoke(['-VerifyArchive', '-ArchivePath', path, '-ExpectedSha256', hash]);
  }
  function reject(args, message) {
    const result = invoke(args);
    assert.notEqual(result.status, 0, result.stdout + result.stderr);
    assert.match(result.stderr, /FAIL:/);
    assert.match(result.stderr, message);
    assert.equal(result.stdout.trim(), '');
  }

  await t.test('matches known SHA256 in either case with literal archive paths', () => {
    for (const hash of [abcSha256, abcSha256.toUpperCase()]) {
      const result = verify(archive, hash);
      assert.equal(result.status, 0, result.stderr);
      const report = JSON.parse(result.stdout);
      assert.equal(report.mode, 'VerifyArchive');
      assert.equal(report.status, 'PASS');
      assert.equal(report.readOnly, true);
      assert.equal(report.archivePath, archive);
      assert.equal(report.expectedSha256, abcSha256.toUpperCase());
      assert.equal(report.actualSha256, abcSha256.toUpperCase());
    }
  });
  await t.test('hashes empty files', () => {
    const result = verify(empty, emptySha256);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(JSON.parse(result.stdout).status, 'PASS');
  });
  await t.test('mismatch reports FAIL and exits nonzero', () => {
    const result = verify(archive, '0'.repeat(64));
    assert.equal(result.status, 1, result.stderr);
    const report = JSON.parse(result.stdout);
    assert.equal(report.status, 'FAIL');
    assert.equal(report.expectedSha256, '0'.repeat(64));
    assert.equal(report.actualSha256, abcSha256.toUpperCase());
  });
  await t.test('requires an exact explicit expected hash before accessing the path', () => {
    const args = ['-VerifyArchive', '-ArchivePath', join(fixtures, 'missing.zip')];
    reject(args, /ExpectedSha256/);
    for (const hash of ['', 'a'.repeat(63), 'a'.repeat(65), 'g'.repeat(64), ' ' + abcSha256, abcSha256 + '\n', 'SHA256:' + abcSha256]) {
      reject([...args, '-ExpectedSha256', hash], /ExpectedSha256/);
    }
  });
  await t.test('requires an explicit readable filesystem file', () => {
    reject(['-VerifyArchive', '-ExpectedSha256', abcSha256], /ArchivePath/);
    reject(['-VerifyArchive', '-ArchivePath', ' ', '-ExpectedSha256', abcSha256], /ArchivePath/);
    for (const path of [join(fixtures, 'missing.zip'), fixtures, 'Env:PATH']) {
      reject(['-VerifyArchive', '-ArchivePath', path, '-ExpectedSha256', abcSha256], /Unable to read archive/);
    }
  });
  await t.test('rejects mixed modes and verification arguments without mode', () => {
    reject(['-Plan', '-VerifyArchive', '-ArchivePath', archive, '-ExpectedSha256', abcSha256], /cannot be combined/);
    for (const args of [['-ArchivePath', archive], ['-ExpectedSha256', abcSha256]]) {
      reject(args, /require -VerifyArchive/);
      reject(['-Plan', ...args], /require -VerifyArchive/);
    }
    assert.notEqual(invoke([]).status, 0);
  });
  await t.test('Plan retains its read-only unverified state', () => {
    const result = invoke(['-Plan']);
    assert.equal(result.status, 0, result.stderr);
    const report = JSON.parse(result.stdout);
    assert.equal(report.mode, 'Plan');
    assert.equal(report.readOnly, true);
    assert.equal(report.installationStatus, 'Not implemented; safe extraction and destination guards still required');
    assert.equal(report.toolchains.length, 2);
    for (const toolchain of report.toolchains) {
      const pin = pins.assets.find(asset => asset.name === toolchain.name);
      assert.equal(toolchain.sha256, pin.sha256);
      assert.equal(toolchain.url, pin.url);
      assert.equal(toolchain.archive, pin.archive);
      assert.equal(toolchain.sha256Source, pin.source);
      assert.equal(toolchain.sha256CheckedOn, '2026-11-05');
      assert.equal(toolchain.sha256Status, 'RECORDED - upstream release asset digest; local archive not verified');
    }
  });
  await t.test('verification preserves fixture contents and modification times without extra files', () => {
    assert.deepEqual(readdirSync(fixtures).sort(), [archive, empty].map(path => path.slice(fixtures.length + 1)).sort());
    for (const { path, bytes, mtimeMs } of before) {
      assert.deepEqual(readFileSync(path), bytes);
      assert.equal(statSync(path).mtimeMs, mtimeMs);
    }
  });
  await t.test('plan fails closed on invalid or mismatched pin manifests', () => {
    for (const change of [
      manifest => { manifest.schemaVersion = 2; },
      manifest => { manifest.assets.pop(); },
      manifest => { manifest.assets[0].sha256 = 'g'.repeat(64); },
      manifest => { manifest.assets[0].archive = 'different.zip'; },
      manifest => { manifest.assets[0].url += '?changed'; },
      manifest => { manifest.assets[1] = manifest.assets[0]; },
    ]) {
      const directory = join(fixtures, 'pin-rejection-' + randomUUID());
      mkdirSync(directory);
      const manifest = structuredClone(pins);
      change(manifest);
      const copy = join(directory, 'sandbox-bootstrap.ps1');
      writeFileSync(copy, readFileSync(script), { flag: 'wx' });
      writeFileSync(join(directory, 'official-pins.json'), JSON.stringify(manifest), { flag: 'wx' });
      const result = spawnSync(powershell, ['-NoProfile', '-NonInteractive', '-File', copy, '-Plan'], {
        cwd: directory, encoding: 'utf8', timeout: 30000,
      });
      assert.ifError(result.error);
      assert.notEqual(result.status, 0);
      assert.equal(result.stdout, '');
      assert.match(result.stderr, /FAIL:/);
    }
  });
});
