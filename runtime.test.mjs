import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs, { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { buildProject, projectToolEnv } from './project-build.mjs';
import { runWasiModule } from './runtime.mjs';
import { sandboxToolchain } from './sandbox-toolchain.mjs';

const wasmtimePath = resolve('selected tools', 'wasmtime');
const modulePath = "-guest module ' [&] \u65e5.wasm";
const args = ['--', '--dir=.', '', 'two words', '"quoted" trailing\\', "'[&] $HOME %PATH%", '\u65e5'];
const cwd = resolve('build directory');
const env = { TEST_VALUE: 'host value' };

test('runtime passes a literal module and guest argv beyond the option separator', () => {
  const result = runWasiModule({ wasmtimePath, modulePath, args, cwd, env }, (file, argv, options) => {
    assert.equal(file, wasmtimePath);
    assert.deepEqual(argv, ['run', '-C', 'cache=n', '--', modulePath, ...args]);
    assert.equal(options.env, env);
    assert.deepEqual(options, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', shell: false });
    return { status: 0, stdout: 'out \u65e5\n', stderr: 'err\n' };
  });
  assert.deepEqual(result, { status: 0, signal: null, stdout: 'out \u65e5\n', stderr: 'err\n', error: null });
});

test('runtime inherits all three stdio streams and returns an unmodified nonzero status', () => {
  const result = runWasiModule({ wasmtimePath, modulePath, stdio: 'inherit' }, (file, argv, options) => {
    assert.equal(file, wasmtimePath);
    assert.deepEqual(argv, ['run', '-C', 'cache=n', '--', modulePath]);
    assert.equal(options.stdio, 'inherit');
    assert.equal(options.cwd, undefined);
    assert.equal(options.env, undefined);
    return { status: 37, stdout: null, stderr: null };
  });
  assert.deepEqual(result, { status: 37, signal: null, stdout: null, stderr: null, error: null });
});

test('runtime preserves process errors, signals and captured output on failure', () => {
  const options = { wasmtimePath, modulePath };
  const error = Object.assign(new Error('spawn failed'), { code: 'EACCES' });
  assert.deepEqual(runWasiModule(options, () => ({ error, stdout: 'partial\n' })),
    { status: null, signal: null, stdout: 'partial\n', stderr: null, error });
  assert.deepEqual(runWasiModule(options, () => ({ status: null, signal: 'SIGTERM' })),
    { status: null, signal: 'SIGTERM', stdout: null, stderr: null, error: null });
  assert.deepEqual(runWasiModule(options, () => ({ status: 3, stdout: '', stderr: 'guest failed\n' })),
    { status: 3, signal: null, stdout: '', stderr: 'guest failed\n', error: null });
});

test('runtime rejects implicit Wasmtime selection and malformed module options before spawning', () => {
  const neverSpawn = () => assert.fail('must reject before spawning');
  for (const path of [undefined, '', 'wasmtime', './wasmtime', ...(process.platform === 'win32' ? ['\\wasmtime.exe', 'C:wasmtime.exe'] : [])]) {
    assert.throws(() => runWasiModule({ wasmtimePath: path, modulePath }, neverSpawn), /wasmtimePath must be an absolute path/);
  }
  for (const invalid of [{ modulePath: '' }, { args: 'text' }, { args: [1] }, { args: new Array(1) }, { stdio: 'ignore' }]) {
    assert.throws(() => runWasiModule({ wasmtimePath, modulePath, ...invalid }, neverSpawn), TypeError);
  }
});

test('runtime reports a real executable launch failure without mapping it to a guest exit', t => {
  const directory = mkdtempSync(join(tmpdir(), 'wasmup-runtime-'));
  t.after(() => rmdirSync(directory));
  const result = runWasiModule({ wasmtimePath: join(directory, 'missing-wasmtime'), modulePath, stdio: 'inherit' });
  assert.equal(result.error?.code, 'ENOENT');
  assert.deepEqual({ ...result, error: null }, { status: null, signal: null, stdout: null, stderr: null, error: null });
});

const fixtureBytes = Buffer.from('0061736d01000000', 'hex');
const fixtureSha256 = '93a44bbb96c751218e4c00d479e4c14358122a389acca16205b1e4d0dc5f9476';
const differentBytes = Buffer.from('changed after verification');
const neverSpawn = () => assert.fail('must reject before spawning');

function pinnedFixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'wasmup-runtime-'));
  const source = join(directory, modulePath);
  t.after(() => {
    rmSync(source, { force: true });
    rmdirSync(directory);
  });
  writeFileSync(source, fixtureBytes);
  return { source, options: { wasmtimePath, modulePath, cwd: directory, expectedModuleSha256: fixtureSha256 } };
}

function assertPreflightFailure(result, code) {
  assert.deepEqual({ ...result, error: null }, {
    status: null, signal: null, stdout: null, stderr: null, error: null,
  });
  assert.equal(result.error?.code, 'ERR_WASMUP_MODULE_' + code);
}

test('pinned runtime launches only the verified bytes, with literal argv, cwd, env, and stdio', t => {
  const { source, options } = pinnedFixture(t);
  const expectedModuleSha256 = fixtureSha256.toUpperCase();
  const snapshots = [];
  for (const stdio of ['pipe', 'inherit']) {
    writeFileSync(source, fixtureBytes);
    const cwd = pathToFileURL(options.cwd);
    const output = stdio === 'pipe' ? { stdout: 'out\n', stderr: 'err\n' } : { stdout: null, stderr: null };
    const result = runWasiModule({ ...options, expectedModuleSha256, cwd, args, stdio, env }, (file, argv, launch) => {
      const snapshot = argv[4];
      snapshots.push(snapshot);
      assert.equal(file, wasmtimePath);
      assert.ok(isAbsolute(snapshot));
      assert.equal(basename(snapshot), 'module.wasm');
      assert.notEqual(snapshot, source);
      assert.deepEqual(argv, ['run', '-C', 'cache=n', '--', snapshot, ...args]);
      assert.deepEqual(launch, {
        cwd, env, encoding: 'utf8', shell: false, stdio: stdio === 'pipe' ? ['ignore', 'pipe', 'pipe'] : 'inherit',
      });
      writeFileSync(source, differentBytes);
      assert.deepEqual(readFileSync(snapshot), fixtureBytes);
      return { status: 0, ...output };
    });
    assert.deepEqual(result, { status: 0, signal: null, ...output, error: null });
    const snapshot = snapshots.at(-1);
    assert.equal(existsSync(snapshot), false);
    assert.equal(existsSync(dirname(snapshot)), false);
  }
  assert.notEqual(snapshots[0], snapshots[1]);
});

test('pinned runtime rejects malformed pins before reading or spawning', t => {
  const read = t.mock.method(fs, 'readFileSync');
  for (const expectedModuleSha256 of [null, 123, '', 'a'.repeat(63), 'a'.repeat(65), 'g'.repeat(64), fixtureSha256 + '\n']) {
    assert.throws(() => runWasiModule({ wasmtimePath, modulePath, expectedModuleSha256 }, neverSpawn),
      { name: 'TypeError', message: /expectedModuleSha256 must be a 64-character hexadecimal/ });
  }
  assert.equal(read.mock.callCount(), 0);
});

test('pinned runtime rejects a wrong digest, a changed module, and a missing module', t => {
  const { source, options } = pinnedFixture(t);
  const createSnapshot = t.mock.method(fs, 'mkdtempSync');
  const wrong = '0'.repeat(64);
  const mismatch = runWasiModule({ ...options, expectedModuleSha256: wrong }, neverSpawn);
  assertPreflightFailure(mismatch, 'SHA256_MISMATCH');
  assert.ok(mismatch.error.message.includes('expected ' + wrong + ', got ' + fixtureSha256));
  writeFileSync(source, differentBytes);
  assertPreflightFailure(runWasiModule(options, neverSpawn), 'SHA256_MISMATCH');
  unlinkSync(source);
  const missing = runWasiModule(options, neverSpawn);
  assertPreflightFailure(missing, 'READ');
  assert.equal(missing.error.cause.code, 'ENOENT');
  assert.equal(createSnapshot.mock.callCount(), 0);
});

test('pinned runtime reports an unreadable source and never spawns', t => {
  const { source, options } = pinnedFixture(t);
  const denied = Object.assign(new Error('permission denied reading test module'), { code: 'EACCES' });
  t.mock.method(fs, 'readFileSync', path => {
    assert.equal(path, source);
    throw denied;
  });
  const result = runWasiModule(options, neverSpawn);
  assertPreflightFailure(result, 'READ');
  assert.equal(result.error.cause, denied);
});

test('pinned runtime reports a snapshot creation failure and removes a partial write', t => {
  const { options } = pinnedFixture(t);
  const denied = Object.assign(new Error('test snapshot directory denied'), { code: 'EACCES' });
  const createSnapshot = t.mock.method(fs, 'mkdtempSync', () => { throw denied; });
  const rejected = runWasiModule(options, neverSpawn);
  assertPreflightFailure(rejected, 'SNAPSHOT');
  assert.equal(rejected.error.cause, denied);
  createSnapshot.mock.restore();

  const diskFull = Object.assign(new Error('test snapshot disk full'), { code: 'ENOSPC' });
  let snapshot;
  t.mock.method(fs, 'writeFileSync', (path, bytes, writeOptions) => {
    snapshot = path;
    writeFileSync(path, bytes.subarray(0, 4), writeOptions);
    throw diskFull;
  });
  const partial = runWasiModule(options, neverSpawn);
  assertPreflightFailure(partial, 'SNAPSHOT');
  assert.equal(partial.error.cause, diskFull);
  assert.equal(existsSync(snapshot), false);
  assert.equal(existsSync(dirname(snapshot)), false);
});

test('pinned runtime cleans up after a guest exit, spawn error, and thrown launch error', t => {
  const { options } = pinnedFixture(t);
  const error = Object.assign(new Error('spawn failed'), { code: 'EACCES' });
  for (const outcome of [{ status: 37 }, { error }, error]) {
    let snapshot;
    const run = () => runWasiModule(options, (_file, argv) => {
      snapshot = argv[4];
      assert.deepEqual(readFileSync(snapshot), fixtureBytes);
      if (outcome === error) throw error;
      return outcome;
    });
    if (outcome === error) {
      assert.throws(run, cause => cause === error);
    } else {
      assert.deepEqual(run(), { status: null, signal: null, stdout: null, stderr: null, error: null, ...outcome });
    }
    assert.equal(existsSync(snapshot), false);
    assert.equal(existsSync(dirname(snapshot)), false);
  }
});

test('pinned runtime reports cleanup failure alongside the guest result or launch error', t => {
  const { options } = pinnedFixture(t);
  let directory;
  t.after(() => { if (directory) rmdirSync(directory); });
  const busy = Object.assign(new Error('test snapshot directory busy'), { code: 'EBUSY' });
  t.mock.method(fs, 'rmdirSync', path => {
    assert.equal(path, directory);
    throw busy;
  });
  const launchError = Object.assign(new Error('test launch error'), { code: 'EACCES' });
  for (const outcome of [{ status: 37, stdout: 'guest output' }, { error: launchError }]) {
    const result = runWasiModule(options, (_file, argv) => {
      directory = dirname(argv[4]);
      return outcome;
    });
    assert.equal(result.status, outcome.status ?? null);
    assert.equal(result.stdout, outcome.stdout ?? null);
    assert.equal(result.error?.code, 'ERR_WASMUP_MODULE_SNAPSHOT_CLEANUP');
    assert.match(result.error.message, /test snapshot directory busy/);
    const cleanupError = outcome.error ? result.error.errors[1] : result.error;
    if (outcome.error) assert.equal(result.error.errors[0], launchError);
    assert.equal(cleanupError.cause, busy);
    assert.equal(existsSync(join(directory, 'module.wasm')), false);
    rmdirSync(directory);
    directory = undefined;
  }
});

test('runtime applies controls before the option separator and keeps guest argv literal', () => {
  const input = new Uint8Array([0x01, 0x00, 0xff, 0x80]).subarray(1, 3);
  const controls = {
    fuel: 123, maxMemoryBytes: 131072, guestTimeoutMs: 100, hostTimeoutMs: 1000,
    maxOutputBytes: 16, stdin: input, output: 'buffer', wasiProfile: 'restricted',
  };
  const stdout = Buffer.from([0x00, 0xff]);
  const stderr = Buffer.from([0x80]);
  const result = runWasiModule({ wasmtimePath, modulePath, args, cwd, env, controls }, (file, argv, options) => {
    assert.equal(file, wasmtimePath);
    assert.deepEqual(argv, [
      'run', '-C', 'cache=n', '-W', 'fuel=123', '-W', 'max-memory-size=131072', '-W', 'timeout=100ms',
      '-W', 'threads=n,shared-memory=n,shared-everything-threads=n,component-model-threading=n',
      '-S', 'preview2=y,inherit-network=n,allow-ip-name-lookup=n,tcp=n,udp=n,http=n,tls=n,inherit-env=n,threads=n',
      '--', modulePath, ...args,
    ]);
    assert.deepEqual(options, {
      cwd, env, shell: false, encoding: 'buffer', stdio: ['pipe', 'pipe', 'pipe'],
      timeout: 1000, maxBuffer: 16, input,
    });
    return { status: 0, stdout, stderr };
  });
  assert.deepEqual(result, { status: 0, signal: null, stdout, stderr, error: null });
});

test('runtime rejects malformed controls and capture settings with inherited stdio before reading or spawning', t => {
  const read = t.mock.method(fs, 'readFileSync');
  const preflight = { wasmtimePath, modulePath, expectedModuleSha256: fixtureSha256 };
  for (const controls of [
    null, 1, 'fuel=1', [], new Date(), { unknown: undefined }, { [Symbol('fuel')]: 1 },
    { stdin: [1] }, { stdin: new Uint16Array(1) }, { stdin: null }, { output: 'bytes' }, { wasiProfile: false },
  ]) {
    assert.throws(() => runWasiModule({ ...preflight, controls }, neverSpawn), TypeError);
  }
  for (const key of ['fuel', 'maxMemoryBytes', 'guestTimeoutMs', 'hostTimeoutMs', 'maxOutputBytes']) {
    for (const value of ['1', 1n, null]) {
      assert.throws(() => runWasiModule({ ...preflight, controls: { [key]: value } }, neverSpawn),
        { name: 'TypeError', message: `controls.${key} must be a number` });
    }
    const max = ['fuel', 'maxMemoryBytes'].includes(key) ? Number.MAX_SAFE_INTEGER : 0x7fffffff;
    for (const value of [0, -1, 1.5, NaN, Infinity, max + 1]) {
      assert.throws(() => runWasiModule({ ...preflight, controls: { [key]: value } }, neverSpawn),
        { name: 'RangeError', message: `controls.${key} must be an integer from 1 to ${max}` });
    }
  }
  for (const controls of [{ stdin: '' }, { maxOutputBytes: 1 }, { output: 'utf8' }]) {
    assert.throws(() => runWasiModule({ ...preflight, controls, stdio: 'inherit' }, neverSpawn), /require stdio/);
  }
  assert.equal(read.mock.callCount(), 0);
});

test('runtime accepts the numeric endpoints and can run the host timer ahead of the guest timer', () => {
  const maxSafe = Number.MAX_SAFE_INTEGER;
  const maxInt = 0x7fffffff;
  const controls = {
    fuel: maxSafe, maxMemoryBytes: maxSafe, guestTimeoutMs: maxInt, hostTimeoutMs: 1, maxOutputBytes: maxInt,
  };
  const error = Object.assign(new Error('host deadline'), { code: 'ETIMEDOUT' });
  const result = runWasiModule({ wasmtimePath, modulePath, controls }, (_file, argv, options) => {
    assert.deepEqual(argv, [
      'run', '-C', 'cache=n', '-W', `fuel=${maxSafe}`, '-W', `max-memory-size=${maxSafe}`,
      '-W', `timeout=${maxInt}ms`, '--', modulePath,
    ]);
    assert.equal(options.timeout, 1);
    assert.equal(options.maxBuffer, maxInt);
    return { signal: 'SIGTERM', stdout: Buffer.from('partial'), error };
  });
  assert.deepEqual(result, { status: null, signal: 'SIGTERM', stdout: 'partial', stderr: null, error });
});

test('runtime encodes text stdin as UTF-8 and can capture bytes with Node’s default buffer policy', () => {
  const input = 'hi \u65e5\0';
  const stdout = Buffer.from(input);
  const result = runWasiModule({ wasmtimePath, modulePath, controls: { stdin: input, output: 'buffer' } },
    (_file, argv, options) => {
      assert.deepEqual(argv, ['run', '-C', 'cache=n', '--', modulePath]);
      assert.deepEqual(options, {
        cwd: undefined, env: undefined, stdio: ['pipe', 'pipe', 'pipe'], encoding: 'buffer', shell: false, input: stdout,
      });
      return { status: 0, stdout };
    });
  assert.equal(result.stdout, stdout);
});

test('runtime bounds returned capture bytes across both streams and preserves the Node overflow error', () => {
  const stdout = Buffer.from([0x00, 0xff, 0x80]);
  const stderr = Buffer.from([0x01, 0x02, 0x03]);
  const error = Object.assign(new Error('read buffer exhausted'), { code: 'ENOBUFS' });
  const base = { wasmtimePath, modulePath };
  const capped = runWasiModule({ ...base, controls: { maxOutputBytes: 4, output: 'buffer' } },
    () => ({ signal: 'SIGTERM', stdout, stderr, error }));
  assert.deepEqual(capped, {
    status: null, signal: 'SIGTERM', stdout, stderr: Buffer.from([0x01]), error,
  });
  const decoded = runWasiModule({ ...base, controls: { maxOutputBytes: 2 } },
    () => ({ status: 0, stdout: Buffer.from('a\u65e5'), stderr: Buffer.from('stderr') }));
  assert.equal(decoded.status, 0);
  assert.equal(decoded.error?.code, 'ENOBUFS');
  assert.equal(decoded.stdout, 'a\ufffd');
  assert.equal(decoded.stderr, '');
});

test('pinned runtime keeps verified bytes and removes the snapshot after controlled failures', t => {
  const { source, options } = pinnedFixture(t);
  for (const code of ['ETIMEDOUT', 'ENOBUFS']) {
    writeFileSync(source, fixtureBytes);
    const error = Object.assign(new Error(code), { code });
    let snapshot;
    const result = runWasiModule({ ...options, args, controls: { fuel: 1, hostTimeoutMs: 1, maxOutputBytes: 1 } },
      (_file, argv, launch) => {
        snapshot = argv[6];
        assert.deepEqual(argv, ['run', '-C', 'cache=n', '-W', 'fuel=1', '--', snapshot, ...args]);
        assert.equal(launch.cwd, options.cwd);
        assert.equal(launch.timeout, 1);
        assert.equal(launch.maxBuffer, 1);
        writeFileSync(source, differentBytes);
        assert.deepEqual(readFileSync(snapshot), fixtureBytes);
        return { error, stdout: Buffer.from('ok') };
      });
    assert.deepEqual(result, { status: null, signal: null, stdout: 'o', stderr: null, error });
    assert.equal(existsSync(snapshot), false);
    assert.equal(existsSync(dirname(snapshot)), false);
  }
});

function buildNativeProbe(t, modulePath, sourceLines, pinned = false) {
  const selected = sandboxToolchain(process.env.WASMUP_TEST_TOOLCHAIN_ROOT, { requireCpp: true });
  const exe = process.platform === 'win32' ? '.exe' : '';
  const temp = resolve(tmpdir());
  const directory = mkdtempSync(join(temp, 'wasmup-runtime-'));
  const source = join(directory, 'probe.c');
  t.after(() => {
    assert.equal(dirname(resolve(directory)), temp);
    rmSync(directory, { recursive: true, force: true });
  });
  // Use the receipt's tools but keep test builds in the disposable fixture.
  mkdirSync(join(directory, 'workspace'));
  writeFileSync(source, sourceLines.join('\n'));
  const built = buildProject({ name: modulePath.slice(0, -5), sources: [source], includeDirs: [] },
    { ...selected, root: directory }, join(selected.sdkRoot, 'bin', 'clang' + exe));
  assert.equal(typeof built, 'string', 'selected Clang must produce the WASI probe');
  return {
    wasmtimePath: join(selected.runtimeRoot, 'wasmtime' + exe),
    modulePath,
    cwd: dirname(built),
    env: projectToolEnv(),
    ...(pinned ? { expectedModuleSha256: createHash('sha256').update(readFileSync(built)).digest('hex') } : {}),
  };
}

function nativeProbe(t, { capture = false, pinned = false } = {}) {
  // Use byte escapes so the expected UTF-8 argv does not depend on the C compiler's source encoding.
  const expected = args.map(arg => '"' + [...Buffer.from(arg)].map(byte => '\\x' + byte.toString(16)).join('') + '"').join(', ');
  return buildNativeProbe(t, modulePath, [
    '#include <stdio.h>',
    '#include <stdlib.h>',
    '#include <string.h>',
    'int main(int argc, char **argv) {',
    '  const char *expected[] = { ' + expected + ' };',
    '  if (argc != ' + (args.length + 2) + ') return 90;',
    ...(pinned ? [
      '  const char *name = argv[0] + strlen(argv[0]);',
      "  while (name != argv[0] && name[-1] != '/' && name[-1] != '\\\\') --name;",
      '  if (strcmp(name, "module.wasm") != 0) return 93;',
    ] : []),
    '  for (int i = 0; i < ' + args.length + '; ++i) {',
    '    if (strcmp(argv[i + 2], expected[i]) != 0) return 91;',
    '    puts(argv[i + 2]);',
    '  }',
    ...(capture ? ['  if (getchar() != EOF) return 92;'] : []),
    '  fputs("guest stderr\\n", stderr);',
    '  return atoi(argv[1]);',
    '}',
  ], pinned);
}

const skipNative = !process.env.WASMUP_TEST_TOOLCHAIN_ROOT && 'set WASMUP_TEST_TOOLCHAIN_ROOT to an existing trusted C/C++ receipt';

test('native Wasmtime inherits stdio and forwards literal argv and exit status', { skip: skipNative }, t => {
  const options = nativeProbe(t);
  for (const status of [0, 37]) {
    const result = runWasiModule({ ...options, args: [String(status), ...args], stdio: 'inherit' });
    assert.ifError(result.error);
    assert.deepEqual(result, { status, stdout: null, stderr: null, signal: null, error: null });
  }
});

test('native Wasmtime captures each UTF-8 stream and gives the guest EOF on stdin', { skip: skipNative }, t => {
  const options = nativeProbe(t, { capture: true });
  const result = runWasiModule({ ...options, args: ['37', ...args] });
  assert.ifError(result.error);
  assert.deepEqual(result, { status: 37, stdout: args.join('\n') + '\n', stderr: 'guest stderr\n', signal: null, error: null });
});

test('native Wasmtime runs the pinned snapshot with literal argv and inherited stdio', { skip: skipNative }, t => {
  const options = nativeProbe(t, { pinned: true });
  const result = runWasiModule({ ...options, args: ['37', ...args], stdio: 'inherit' });
  assert.ifError(result.error);
  assert.deepEqual(result, { status: 37, stdout: null, stderr: null, signal: null, error: null });
});

test('native Wasmtime runs the pinned snapshot with captured output and EOF on stdin', { skip: skipNative }, t => {
  const options = nativeProbe(t, { capture: true, pinned: true });
  const result = runWasiModule({ ...options, args: ['37', ...args] });
  assert.ifError(result.error);
  assert.deepEqual(result, { status: 37, stdout: args.join('\n') + '\n', stderr: 'guest stderr\n', signal: null, error: null });
});

function nativeControlsProbe(t, pinned = false) {
  return buildNativeProbe(t, 'controls.wasm', [
    '#include <stdint.h>',
    '#include <stdio.h>',
    '#include <stdlib.h>',
    '#include <string.h>',
    '#include <wasi/api.h>',
    '',
    'int main(int argc, char **argv) {',
    '  if (argc < 2) return 90;',
    '  if (!strcmp(argv[1], "loop")) {',
    '    volatile unsigned turn = 0;',
    '    for (;;) ++turn;',
    '  }',
    '  if (!strcmp(argv[1], "grow")) {',
    '    size_t pages = __builtin_wasm_memory_size(0);',
    '    if (pages > 4) return 91;',
    '    return __builtin_wasm_memory_grow(0, 8 - pages) == SIZE_MAX ? 42 : 0;',
    '  }',
    '  if (!strcmp(argv[1], "echo")) {',
    '    unsigned char buf[64];',
    '    size_t n;',
    '    while ((n = fread(buf, 1, sizeof(buf), stdin)) != 0) {',
    '      if (fwrite(buf, 1, n, stdout) != n || fwrite(buf, 1, n, stderr) != n) return 92;',
    '    }',
    '    return ferror(stdin) ? 93 : 0;',
    '  }',
    '  if (!strcmp(argv[1], "output")) {',
    '    unsigned char buf[4096];',
    "    memset(buf, 'x', sizeof(buf));",
    '    fwrite(buf, 1, sizeof(buf), stdout);',
    '    fwrite(buf, 1, sizeof(buf), stderr);',
    '    return 0;',
    '  }',
    '  if (!strcmp(argv[1], "profile")) {',
    '    __wasi_prestat_t prestat;',
    '    if (getenv("WASMUP_RUNTIME_PROBE_VALUE")) return 94;',
    '    if (__wasi_fd_prestat_get(3, &prestat) != __WASI_ERRNO_BADF) return 95;',
    '    if (argc != 4 || strcmp(argv[2], "--dir=.") || strcmp(argv[3], "--env=WASMUP_RUNTIME_PROBE_VALUE=guest")) return 96;',
    '    return 0;',
    '  }',
    '  return 97;',
    '}',
  ], pinned);
}

test('native Wasmtime traps when the guest exhausts fuel', { skip: skipNative }, t => {
  const options = nativeControlsProbe(t);
  const controls = { fuel: 10_000, hostTimeoutMs: 5_000 };
  const launch = { ...options, stdio: 'inherit', controls };
  const finite = runWasiModule({ ...launch, args: ['grow'] });
  assert.ifError(finite.error);
  assert.equal(finite.status, 0);
  const result = runWasiModule({ ...launch, args: ['loop'] });
  assert.ifError(result.error);
  assert.equal(result.signal, null);
  assert.ok(result.status > 0);
  t.diagnostic(`Fuel exhaustion exit status: ${result.status}`);
});

test('native Wasmtime rejects guest linear-memory growth beyond the configured bytes', { skip: skipNative }, t => {
  const options = { ...nativeControlsProbe(t), args: ['grow'], stdio: 'inherit' };
  for (const [controls, status] of [[undefined, 0], [{ maxMemoryBytes: 4 * 65536 }, 42]]) {
    const result = runWasiModule({ ...options, controls });
    assert.deepEqual(result, { status, signal: null, stdout: null, stderr: null, error: null });
  }
});

test('native Wasmtime interrupts the guest before the fallback host deadline', { skip: skipNative }, t => {
  const options = nativeControlsProbe(t);
  const controls = { guestTimeoutMs: 50, hostTimeoutMs: 5_000 };
  const launch = { ...options, stdio: 'inherit', controls };
  const finite = runWasiModule({ ...launch, args: ['grow'] });
  assert.ifError(finite.error);
  assert.equal(finite.status, 0);
  const result = runWasiModule({ ...launch, args: ['loop'] });
  assert.ifError(result.error);
  assert.equal(result.signal, null);
  assert.ok(result.status > 0);
  t.diagnostic(`Guest deadline exit status: ${result.status}`);
});

test('native host deadline times out a pinned Wasmtime subprocess and removes its snapshot', { skip: skipNative }, t => {
  const options = nativeControlsProbe(t, true);
  let snapshot;
  const result = runWasiModule({
    ...options, args: ['loop'], stdio: 'inherit', controls: { hostTimeoutMs: 500 },
  }, (file, argv, launch) => {
    snapshot = argv[4];
    assert.equal(basename(snapshot), 'module.wasm');
    assert.equal(createHash('sha256').update(readFileSync(snapshot)).digest('hex'), options.expectedModuleSha256);
    return spawnSync(file, argv, launch);
  });
  assert.equal(existsSync(snapshot), false);
  assert.equal(existsSync(dirname(snapshot)), false);
  assert.equal(result.error?.code, 'ETIMEDOUT', result.error?.message);
  assert.equal(result.status, null);
  t.diagnostic(`Host deadline signal: ${result.signal}`);
});

test('native restricted profile leaves guest environment and preopens absent', { skip: skipNative }, t => {
  const options = nativeControlsProbe(t);
  const result = runWasiModule({
    ...options,
    env: { ...options.env, WASMUP_RUNTIME_PROBE_VALUE: 'host' },
    args: ['profile', '--dir=.', '--env=WASMUP_RUNTIME_PROBE_VALUE=guest'],
    stdio: 'inherit',
    controls: {
      wasiProfile: 'restricted', fuel: 100_000, maxMemoryBytes: 4 * 65536, guestTimeoutMs: 500, hostTimeoutMs: 5_000,
    },
  });
  assert.deepEqual(result, { status: 0, signal: null, stdout: null, stderr: null, error: null });
});

for (const [label, stdin, output] of [
  ['text', 'echo \u65e5\n', undefined],
  ['binary', Buffer.from([0xff, 0x00, 0x80, 0x0a]), 'buffer'],
]) {
  test(`native pinned Wasmtime round-trips ${label} stdin to both captured streams`, { skip: skipNative }, t => {
    const options = nativeControlsProbe(t, true);
    const result = runWasiModule({
      ...options, args: ['echo'], controls: { stdin, output, maxOutputBytes: 128 },
    });
    assert.ifError(result.error);
    assert.deepEqual(result, { status: 0, signal: null, stdout: stdin, stderr: stdin, error: null });
  });
}

test('native Wasmtime capture reports overflow and bounds the bytes returned', { skip: skipNative }, t => {
  const options = nativeControlsProbe(t);
  const maxOutputBytes = 64;
  const result = runWasiModule({
    ...options, args: ['output'], controls: { maxOutputBytes, output: 'buffer' },
  });
  assert.equal(result.error?.code, 'ENOBUFS', result.error?.message);
  const capturedBytes = (result.stdout?.length ?? 0) + (result.stderr?.length ?? 0);
  assert.ok(capturedBytes > 0 && capturedBytes <= maxOutputBytes);
});
