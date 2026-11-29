import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync, readFileSync, readdirSync } from 'node:fs';
import { projectRoot, prepareSandbox } from './sandbox-preflight.mjs';

const ps = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const script = join(projectRoot, 'scripts', 'c-hello.ps1');
const quote = value => "'" + value.replaceAll("'", "''") + "'";
function command(code) {
  const r = spawnSync(ps, ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(code, 'utf16le').toString('base64')], { encoding: 'utf8', timeout: 30000 });
  assert.ifError(r.error);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return r.stdout;
}

test('C trial plan uses exactly the recorded Windows assets', { skip: process.platform !== 'win32' }, () => {
  const plan = JSON.parse(command(`& ${quote(script)} -Plan`));
  assert.deepEqual(plan.assets.map(a => a.version), ['34', '50.0.1']);
  assert.equal(plan.extraction, 'Windows inbox tar.exe');
});

test('C trial rejects unsafe native listings and refuses existing file writes', { skip: process.platform !== 'win32' }, t => {
  prepareSandbox();
  const fixture = join(projectRoot, '.sandbox', 'workspace', 'c-guards-' + randomUUID());
  mkdirSync(fixture);
  t.diagnostic('Retained fixture: ' + fixture);
  const output = command(`
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
# Load only the actual function definitions, without executing installation code.
$tokens = $null; $errors = $null
$ast = [Management.Automation.Language.Parser]::ParseFile(${quote(script)}, [ref]$tokens, [ref]$errors)
if ($errors.Count) { throw ($errors | Out-String) }
foreach ($name in @('Check-Names', 'Write-NewText')) {
  $fn = $ast.Find({ param($a) $a -is [Management.Automation.Language.FunctionDefinitionAst] -and $a.Name -eq $name }, $true)
  . ([scriptblock]::Create($fn.Extent.Text))
}
$ok = Check-Names @('sdk/', 'sdk/bin/', 'sdk/bin/clang.exe') @('drwxr-xr-x x', 'drwxr-xr-x x', '-rwxr-xr-x x') 'sdk'
if ($ok.Count -ne 3) { throw 'Valid listing failed' }
$cases = @('../bad', '/bad', 'C:/bad', 'sdk/../bad', 'sdk/./bad', 'sdk//bad', 'sdk/x:y', 'sdk/CON.txt', 'sdk/lpt1', 'sdk/x.', 'sdk/x ', 'sdk/x\\y', 'sdk/*', 'other/file')
$checks = 0
foreach ($bad in $cases) {
  $rejected = $false
  try { $null = Check-Names @($bad) @('-rw-r--r-- x') 'sdk' } catch { $rejected = $true }
  if (-not $rejected) { throw "Accepted unsafe name: $bad" }; $checks++
}
foreach ($mode in @('lrwxrwxrwx x', 'hrw-r--r-- x', 'prw-r--r-- x', '-rwsr-xr-x x', 'drwxr-xr-x x')) {
  $rejected = $false
  try { $null = Check-Names @('sdk/file') @($mode) 'sdk' } catch { $rejected = $true }
  if (-not $rejected) { throw "Accepted special type: $mode" }; $checks++
}
foreach ($pair in @(@('sdk/a', 'sdk/a'), @('sdk/A', 'sdk/a'), @('sdk/a', 'sdk/a/b'), @('sdk/a/b', 'sdk/a'))) {
  $rejected = $false
  try { $null = Check-Names $pair @('-rw-r--r-- x', '-rw-r--r-- x') 'sdk' } catch { $rejected = $true }
  if (-not $rejected) { throw 'Accepted collision' }; $checks++
}
$file = ${quote(join(fixture, 'preserve.txt'))}
Write-NewText $file 'original'
$rejected = $false
try { Write-NewText $file 'replacement' } catch { $rejected = $true }
if (-not $rejected -or [IO.File]::ReadAllText($file) -cne 'original') { throw 'Exclusive write failed' }
"PASS: $checks rejected listings; existing bytes preserved"
`);
  assert.match(output, /PASS: 23 rejected listings; existing bytes preserved/);
});

test('C trial rejects wrong archive bytes before extraction', { skip: process.platform !== 'win32' }, t => {
  prepareSandbox();
  const fixture = join(projectRoot, '.sandbox', 'workspace', 'c-bad-pin-' + randomUUID());
  mkdirSync(fixture);
  const archive = join(fixture, 'wasi-sdk-34.0-x86_64-windows.tar.gz');
  writeFileSync(archive, 'incorrect archive', { flag: 'wx' });
  const r = spawnSync(ps, ['-NoProfile', '-NonInteractive', '-File', script, '-ArchiveDirectory', fixture], { encoding: 'utf8', timeout: 30000 });
  assert.ifError(r.error);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /SHA256 mismatch/);
  const run = r.stdout.match(/Retained run: (.+)/)?.[1].trim();
  assert.ok(run, r.stdout);
  assert.deepEqual(readdirSync(join(run, 'tools')), []);
  assert.deepEqual(readdirSync(join(run, 'workspace')), []);
  assert.equal(readFileSync(archive, 'utf8'), 'incorrect archive');
  assert.equal(readFileSync(join(run, 'downloads', 'wasi-sdk-34.0-x86_64-windows.tar.gz'), 'utf8'), 'incorrect archive');
  t.diagnostic('Retained rejected run: ' + run);
});
