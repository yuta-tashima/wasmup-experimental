import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const ps = join(process.env.SystemRoot || 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe');
const q = s => "'" + s.replaceAll("'", "''") + "'";
function invoke(file, args, cwd, env = process.env) {
  const r = spawnSync(file, args, { cwd, env, encoding: 'utf8', timeout: 240000 });
  assert.ifError(r.error);
  return r;
}
function fixture(t) {
  const base = join(root, '.sandbox', 'workspace');
  mkdirSync(base, { recursive: true });
  const dir = mkdtempSync(join(base, "windows user ' [literal] "));
  t.diagnostic('Retained fixture: ' + dir);
  return dir;
}
const hash = file => createHash('sha256').update(readFileSync(file)).digest('hex');

test('Windows user setup rejects invalid selections/options without writes', { skip: process.platform !== 'win32' }, t => {
  const dir = fixture(t);
  const target = join(dir, 'new');
  for (const args of [['setup-user'], ['setup-user', dir, '--unexpected', target],
    ['setup-user', dir, '--user-directory', target], ['--selection-file', join(dir, 'missing'), 'doctor']]) {
    const r = invoke(process.execPath, [join(root, 'cli.mjs'), ...args], dir);
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.equal(existsSync(target), false);
  }
  for (const args of [['-SelectToolchain', ' '], ['-Plan', '-SelectToolchain', dir],
    ['-Install', '-SelectToolchain', dir], ['-SelectToolchain', dir, '-ArchiveDirectory', dir],
    ['-UserDirectory', target], ['-SelectToolchain', dir, '-UserDirectory', ' ']]) {
    assert.notEqual(invoke(ps, ['-NoProfile', '-NonInteractive', '-File', join(root, 'install.ps1'), ...args], dir).status, 0);
  }
});

// Explicit offline archive input; never downloads or uses developer toolchains.
test('fresh Windows checkout: install, persistent selection, short command in two new shells, preservation and failure regressions', {
  skip: process.platform !== 'win32' || !process.env.WASMUP_TEST_ARCHIVES,
}, async t => {
  const dir = fixture(t);
  const checkout = join(dir, 'checkout');
  mkdirSync(checkout); mkdirSync(join(checkout, 'scripts'));
  for (const name of ['install.ps1', 'cli.mjs', 'adapters.mjs', 'project-build.mjs', 'cargo-project.mjs', 'tinygo-project.mjs', 'cmake-project.mjs', 'zig-project.mjs', 'zig-single-file.mjs', 'zig-plan.mjs', 'assemblyscript-single-file.mjs', 'assemblyscript-project.mjs', 'polyglot-project.mjs', 'runtime.mjs', 'wasm-signatures.mjs', 'scripts/official-pins-zig.json', 'sandbox-toolchain.mjs', 'windows-user.mjs', 'hello.c', 'hello_cpp.cpp',
    'scripts/c-hello.ps1', 'scripts/official-pins.json']) copyFileSync(join(root, name), join(checkout, name));
  const local = join(dir, 'local app data'); mkdirSync(local);
  const env = { ...process.env, LOCALAPPDATA: local, PATH: dirname(process.execPath), Path: dirname(process.execPath) };
  const install = invoke(ps, ['-NoProfile', '-NonInteractive', '-File', join(checkout, 'install.ps1'),
    '-Install', '-ArchiveDirectory', process.env.WASMUP_TEST_ARCHIVES], dir, env);
  assert.equal(install.status, 0, install.stdout + install.stderr);
  assert.match(install.stdout, /Hello from WASMUP/);
  assert.match(install.stdout, /Hello from C\+\+ WASMUP/);
  const run = join(checkout, '.sandbox', readdirSync(join(checkout, '.sandbox'))[0]);
  assert.deepEqual(JSON.parse(readFileSync(join(run, 'result.json'))).cppOutput, ['Hello from C++ WASMUP']);
  const preserved = [join(run, 'result.json'), join(run, 'workspace', 'hello.wasm'), join(run, 'workspace', 'hello_cpp.wasm')];
  const before = preserved.map(hash);
  const selectArgs = ['-NoProfile', '-NonInteractive', '-File', join(checkout, 'install.ps1'), '-SelectToolchain', run];
  const setup = invoke(ps, selectArgs, dir, env);
  assert.equal(setup.status, 0, setup.stdout + setup.stderr);
  const home = join(local, 'WASMUP');
  const config = join(home, 'selection.json');
  const activate = join(home, 'activate.ps1');
  assert.equal(JSON.parse(readFileSync(config)).toolchainRoot, run);
  const setupHashes = [config, activate].map(hash);
  assert.notEqual(invoke(ps, selectArgs, dir, env).status, 0, 'existing setup must be refused');
  assert.deepEqual([config, activate].map(hash), setupHashes);
  const occupied = join(local, 'occupied'); mkdirSync(occupied);
  const sentinel = join(occupied, 'sentinel'); writeFileSync(sentinel, 'preserve', { flag: 'wx' });
  const redirected = join(local, 'redirected'); symlinkSync(occupied, redirected, 'junction');
  for (const destination of [occupied, redirected, join(redirected, 'new'), 'relative-directory']) {
    assert.notEqual(invoke(ps, [...selectArgs, '-UserDirectory', destination], dir, env).status, 0);
  }
  assert.equal(readFileSync(sentinel, 'utf8'), 'preserve');
  assert.deepEqual(readdirSync(occupied), ['sentinel']);
  const custom = join(local, 'custom \u65e5\u672c\u8a9e');
  const customSetup = invoke(ps, [...selectArgs, '-UserDirectory', custom], dir, env);
  assert.equal(customSetup.status, 0, customSetup.stdout + customSetup.stderr);
  // New processes and empty PATH establish persisted selection and absolute Node/CLI paths.
  // PS 5.1 native invocation normalizes a missing PATH to ""; compare string contents.
  for (const activation of [activate, join(custom, 'activate.ps1')]) {
    const command = `$ErrorActionPreference='Stop'; $before=[string]$env:PATH; . ${q(activation)}; wasmup doctor; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; wasmup run ${q(join(checkout, 'hello.c'))}; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; wasmup run ${q(join(checkout, 'hello_cpp.cpp'))}; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; if ([string]$env:PATH -cne $before) { throw 'PATH changed' }; wasmup build ${q(join(dir, 'missing.c'))}; if ($LASTEXITCODE -ne 2) { throw 'Exit status lost' }; exit 0`;
    const r = invoke(ps, ['-NoProfile', '-NonInteractive', '-Command', command], dir, { ...env, PATH: '', Path: '' });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /clang: available/);
    assert.match(r.stdout, /rustc: missing/);
    assert.match(r.stdout, /Hello from WASMUP/);
    assert.match(r.stdout, /Hello from C\+\+ WASMUP/);
    assert.doesNotMatch(r.stdout, /\.toolchains/);
  }
  const collision = invoke(ps, ['-NoProfile', '-NonInteractive', '-Command',
    `function global:wasmup { 'sentinel' }; try { . ${q(activate)}; exit 9 } catch { }; if ((wasmup) -ne 'sentinel') { exit 8 }`], dir, { ...env, PATH: '', Path: '' });
  assert.equal(collision.status, 0, collision.stderr);
  const mixed = invoke(process.execPath, [join(checkout, 'cli.mjs'), '--selection-file', config, '--toolchain-root', run, 'doctor'], dir);
  assert.equal(mixed.status, 2);
  const artifacts = readdirSync(join(run, 'workspace')).filter(n => n.startsWith('cli-'));
  assert.equal(artifacts.length, 4);
  for (const artifact of artifacts) assert.equal(readdirSync(join(run, 'workspace', artifact)).length, 1);
  const invalidSources = ['compile failure.c', 'compile failure.cpp'].map(name => join(dir, name));
  const exitSources = ['exit status.c', 'exit status.cpp'].map(name => join(dir, name));
  for (const source of invalidSources) writeFileSync(source, '#error WASMUP_EXPECTED_COMPILE_FAILURE\n', { flag: 'wx' });
  for (const source of exitSources) writeFileSync(source,
    '#include <stdio.h>\nint main(void) { puts("WASMUP_EXIT_37"); return 37; }\n', { flag: 'wx' });
  const selected = args => invoke(process.execPath,
    [join(checkout, 'cli.mjs'), '--selection-file', config, ...args], dir, { ...env, PATH: '', Path: '' });
  const modules = [];
  await t.test('C/C++ compile failure returns 1 without reporting a build or running a module', () => {
    for (const source of invalidSources) {
      for (const action of ['build', 'run']) {
        const r = selected([action, source]);
        assert.equal(r.status, 1, r.stdout + r.stderr);
        assert.match(r.stderr, /WASMUP_EXPECTED_COMPILE_FAILURE/);
        assert.doesNotMatch(r.stdout, /Built:|WASMUP_EXIT_37|Hello from/);
      }
    }
  });
  await t.test('C/C++ source and direct Wasm runs preserve program exit status 37', () => {
    for (const source of exitSources) {
      const build = selected(['build', source]);
      assert.equal(build.status, 0, build.stdout + build.stderr);
      const module = build.stdout.match(/Built: (.+)/)?.[1].trim();
      assert.ok(module, build.stdout);
      modules.push(module); preserved.push(module); before.push(hash(module));
      for (const input of [source, module]) {
        const r = selected(['run', input]);
        assert.equal(r.status, 37, r.stdout + r.stderr);
        assert.ok(r.stdout.trim().endsWith('WASMUP_EXIT_37'), r.stdout);
      }
    }
  });
  await t.test('two fresh PowerShell sessions activate saved selection and preserve failure statuses', () => {
    for (let i = 0; i < 2; i++) {
      const cwd = join(dir, 'fresh session ' + i); mkdirSync(cwd);
      const command = `$ErrorActionPreference='Stop'; if (Get-Command wasmup -ErrorAction SilentlyContinue) { throw 'Unexpected existing command' }; $before=[string]$env:PATH; . ${q(activate)}; wasmup run ${q(modules[0])}; if ($LASTEXITCODE -ne 37) { throw 'Program exit status lost' }; wasmup run ${q(invalidSources[0])}; if ($LASTEXITCODE -ne 1) { throw 'Compile exit status lost' }; if ([string]$env:PATH -cne $before) { throw 'PATH changed' }; exit 0`;
      const r = invoke(ps, ['-NoProfile', '-NonInteractive', '-Command', command], cwd, { ...env, PATH: '', Path: '' });
      assert.equal(r.status, 0, r.stdout + r.stderr);
      assert.match(r.stdout, /WASMUP_EXIT_37/);
      assert.match(r.stderr, /WASMUP_EXPECTED_COMPILE_FAILURE/);
      assert.doesNotMatch(r.stdout, /Built:|Hello from/);
    }
  });
  assert.deepEqual(preserved.map(hash), before);
  assert.deepEqual([config, activate].map(hash), setupHashes);
  assert.equal(existsSync(join(checkout, 'dist')), false);
  assert.equal(existsSync(join(checkout, '.toolchains')), false);
  // Corrupt persisted selection must fail closed rather than discover PATH tools.
  const invalid = join(dir, 'invalid-selection.json');
  writeFileSync(invalid, JSON.stringify({ version: 1, toolchainRoot: dir }), { flag: 'wx' });
  assert.equal(invoke(process.execPath, [join(checkout, 'cli.mjs'), '--selection-file', invalid, 'doctor'], dir).status, 2);
  t.diagnostic('Verified actual install: ' + run);
});
