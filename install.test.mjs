import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { prepareSandbox } from './scripts/sandbox-preflight.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const script = join(root, 'install.ps1');
const powershell = process.platform === 'win32'
  ? join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe') : null;
function invoke(args, entry = script, cwd = dirname(root)) {
  const r = spawnSync(powershell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-File', entry, ...args], {
    cwd, encoding: 'utf8', timeout: 30000,
  });
  assert.ifError(r.error);
  assert.equal(r.signal, null);
  return r;
}
function fixture(t) {
  prepareSandbox();
  const path = join(root, '.sandbox', 'workspace', "installer review ' [literal] " + randomUUID());
  mkdirSync(path);
  t.diagnostic('Retained fixture: ' + path);
  return path;
}

test('installer read-only modes preserve compatibility on PowerShell 5.1', { skip: !powershell }, t => {
  const version = spawnSync(powershell, ['-NoProfile', '-NonInteractive', '-Command', '$PSVersionTable.PSVersion.ToString()'], { encoding: 'utf8' });
  assert.equal(version.status, 0, version.stderr);
  assert.match(version.stdout.trim(), /^5\.1\./);
  const directory = fixture(t);
  const entry = join(directory, 'install.ps1');
  mkdirSync(join(directory, 'scripts'));
  writeFileSync(entry, readFileSync(script), { flag: 'wx' });
  for (const name of ['c-hello.ps1', 'official-pins.json']) {
    writeFileSync(join(directory, 'scripts', name), readFileSync(join(root, 'scripts', name)), { flag: 'wx' });
  }
  const before = readdirSync(directory).sort();
  for (const mode of ['Plan', 'Help']) {
    const r = invoke(['-' + mode], entry);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stderr, '');
    for (const text of [mode + ' (read-only)', 'Windows x64', 'Windows PowerShell 5.1',
      'Hello from WASMUP', 'SHA256', 'not accessed', 'Clean Windows x64',
      'powershell.exe -NoProfile -File .\\install.ps1 -Install']) assert.ok(r.stdout.includes(text), text);
    if (mode === 'Plan') {
      const plan = JSON.parse(r.stdout.slice(r.stdout.indexOf('{')));
      assert.deepEqual(plan.assets.map(a => a.version), ['34', '50.0.1']);
      assert.equal(plan.extraction, 'Windows inbox tar.exe');
      assert.equal(plan.command, 'powershell.exe -NoProfile -File .\\install.ps1 -Install');
    }
  }
  assert.equal(invoke([]).stdout, invoke(['-Help']).stdout);
  assert.equal(invoke([]).status, 0);
  assert.deepEqual(readdirSync(directory).sort(), before);
});

test('installer rejects mixed modes and misplaced archive options before dispatch', { skip: !powershell }, () => {
  for (const args of [['-Plan', '-Help'], ['-Install', '-Plan'], ['-Help', '-Install'],
    ['-Install', '-Plan', '-Help'], ['-VerifyArchive'], ['unexpected'], ['-Plan', '-Unexpected'],
    ['-ArchiveDirectory', 'missing'], ['-Plan', '-ArchiveDirectory', 'missing'],
    ['-Help', '-ArchiveDirectory', 'missing'], ['-Install', '-ArchiveDirectory', ' ']]) {
    const r = invoke(args);
    assert.notEqual(r.status, 0, args.join(' '));
    assert.equal(r.stdout, '');
    assert.ok(r.stderr.length > 0);
  }
});

test('installer dispatches only explicit Install to its adjacent proven helper', { skip: !powershell }, t => {
  const directory = fixture(t);
  const entry = join(directory, 'install.ps1');
  mkdirSync(join(directory, 'scripts'));
  writeFileSync(entry, readFileSync(script), { flag: 'wx' });
  writeFileSync(join(directory, 'scripts', 'c-hello.ps1'),
    'param([switch]$Plan, [string]$ArchiveDirectory)\nif ($Plan) { throw "Plan sentinel" }\nif ($ArchiveDirectory) { "Archive: $ArchiveDirectory" } else { "Install sentinel" }', { flag: 'wx' });
  assert.equal(invoke(['-Help'], entry).status, 0);
  assert.equal(invoke([], entry).status, 0);
  const plan = invoke(['-Plan'], entry);
  assert.notEqual(plan.status, 0);
  assert.match(plan.stderr, /Plan sentinel/);
  const install = invoke(['-Install'], entry);
  assert.equal(install.status, 0, install.stderr);
  assert.equal(install.stdout.trim(), 'Install sentinel');
  const archives = "relative archives ' [literal]";
  const offline = invoke(['-Install', '-ArchiveDirectory', archives], entry);
  assert.equal(offline.status, 0, offline.stderr);
  assert.equal(offline.stdout.trim(), 'Archive: ' + archives);
});

test('root Install rejects incorrect checksum before extraction and preserves input', { skip: !powershell }, t => {
  const directory = fixture(t);
  const archive = join(directory, 'wasi-sdk-34.0-x86_64-windows.tar.gz');
  writeFileSync(archive, 'incorrect archive', { flag: 'wx' });
  const r = invoke(['-Install', '-ArchiveDirectory', directory]);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /SHA256 mismatch/);
  const run = r.stdout.match(/Retained run: (.+)/)?.[1].trim();
  assert.ok(run, r.stdout);
  assert.deepEqual(readdirSync(join(run, 'tools')), []);
  assert.deepEqual(readdirSync(join(run, 'workspace')), []);
  assert.equal(existsSync(join(run, 'result.json')), false);
  assert.equal(readFileSync(archive, 'utf8'), 'incorrect archive');
  assert.equal(readFileSync(join(run, 'downloads', 'wasi-sdk-34.0-x86_64-windows.tar.gz'), 'utf8'), 'incorrect archive');
  t.diagnostic('Retained rejected run: ' + run);
});
