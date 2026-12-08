import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, parse, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { types } from 'node:util';

const controlLimits = {
  fuel: Number.MAX_SAFE_INTEGER,
  maxMemoryBytes: Number.MAX_SAFE_INTEGER,
  guestTimeoutMs: 0x7fffffff,
  hostTimeoutMs: 0x7fffffff,
  maxOutputBytes: 0x7fffffff,
};
const controlKeys = new Set([...Object.keys(controlLimits), 'stdin', 'output', 'wasiProfile']);
const restrictedWasiFlags = [
  '-W', 'threads=n,shared-memory=n,shared-everything-threads=n,component-model-threading=n',
  '-S', 'preview2=y,inherit-network=n,allow-ip-name-lookup=n,tcp=n,udp=n,http=n,tls=n,inherit-env=n,threads=n',
];

export function runWasiModule({
  wasmtimePath, modulePath, args = [], cwd, env, stdio = 'pipe', expectedModuleSha256, controls,
}, spawn = spawnSync) {
  if (typeof modulePath !== 'string' || !modulePath) throw new TypeError('modulePath must be a nonempty string');
  if (!Array.isArray(args) || ![...args].every(arg => typeof arg === 'string')) {
    throw new TypeError('args must be an array of strings');
  }
  if (stdio !== 'pipe' && stdio !== 'inherit') throw new TypeError("stdio must be 'pipe' or 'inherit'");
  assertWasmtimePath(wasmtimePath);
  const { flags, spawnOptions, maxOutputBytes, output } = executionControls(controls, stdio);
  const pipes = [spawnOptions.input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'];
  const launch = path => {
    const result = launchWasi(wasmtimePath, [...flags, '--', path, ...args], {
      cwd, env, stdio: stdio === 'pipe' ? pipes : 'inherit',
    }, spawn, spawnOptions);
    if (maxOutputBytes !== undefined) limitCapturedOutput(result, maxOutputBytes, output);
    return result;
  };
  if (expectedModuleSha256 === undefined) return launch(modulePath);
  if (typeof expectedModuleSha256 !== 'string' || expectedModuleSha256.length !== 64 ||
      !/^[0-9a-f]+$/i.test(expectedModuleSha256)) {
    throw new TypeError('expectedModuleSha256 must be a 64-character hexadecimal SHA-256 digest');
  }
  return runPinnedModule(modulePath, cwd, expectedModuleSha256.toLowerCase(), launch);
}

function executionControls(controls = {}, stdio) {
  if (controls === null || typeof controls !== 'object' ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(controls))) {
    throw new TypeError('controls must be a plain object');
  }
  const settings = Object.create(null);
  for (const key of Reflect.ownKeys(controls)) {
    if (!controlKeys.has(key)) throw new TypeError(`Unknown execution control: ${String(key)}`);
    const value = controls[key];
    settings[key] = value;
    if (value === undefined || !Object.hasOwn(controlLimits, key)) continue;
    const max = controlLimits[key];
    if (typeof value !== 'number') throw new TypeError(`controls.${key} must be a number`);
    if (!Number.isSafeInteger(value) || value < 1 || value > max) {
      throw new RangeError(`controls.${key} must be an integer from 1 to ${max}`);
    }
  }

  const { fuel, maxMemoryBytes, guestTimeoutMs, hostTimeoutMs, maxOutputBytes, stdin, output, wasiProfile } = settings;
  if (stdin !== undefined && typeof stdin !== 'string' && !types.isUint8Array(stdin)) {
    throw new TypeError('controls.stdin must be a string or Uint8Array (including Buffer)');
  }
  if (output !== undefined && output !== 'utf8' && output !== 'buffer') {
    throw new TypeError("controls.output must be 'utf8' or 'buffer'");
  }
  if (wasiProfile !== undefined && wasiProfile !== 'restricted') {
    throw new TypeError("controls.wasiProfile must be 'restricted' when supplied");
  }
  if (stdio === 'inherit' && (stdin !== undefined || maxOutputBytes !== undefined || output !== undefined)) {
    throw new TypeError("controls.stdin, controls.maxOutputBytes and controls.output require stdio: 'pipe'");
  }

  const flags = [];
  if (fuel !== undefined) flags.push('-W', `fuel=${fuel}`);
  if (maxMemoryBytes !== undefined) flags.push('-W', `max-memory-size=${maxMemoryBytes}`);
  if (guestTimeoutMs !== undefined) flags.push('-W', `timeout=${guestTimeoutMs}ms`);
  if (wasiProfile === 'restricted') flags.push(...restrictedWasiFlags);

  const spawnOptions = {};
  if (hostTimeoutMs !== undefined) spawnOptions.timeout = hostTimeoutMs;
  if (stdin !== undefined) spawnOptions.input = typeof stdin === 'string' ? Buffer.from(stdin, 'utf8') : stdin;
  if (maxOutputBytes !== undefined) spawnOptions.maxBuffer = maxOutputBytes;
  if (maxOutputBytes !== undefined || output === 'buffer') spawnOptions.encoding = 'buffer';
  return { flags, spawnOptions, maxOutputBytes, output };
}

function limitCapturedOutput(result, remaining, output) {
  // Node can read beyond maxBuffer by a chunk before terminating the child.
  for (const stream of ['stdout', 'stderr']) {
    let bytes = result[stream];
    if (bytes === null) continue;
    if (bytes.length > remaining) {
      bytes = Buffer.from(bytes.subarray(0, remaining));
      result.error ??= Object.assign(new Error('Captured output exceeded controls.maxOutputBytes'), { code: 'ENOBUFS' });
    }
    remaining -= bytes.length;
    result[stream] = output === 'buffer' ? bytes : bytes.toString('utf8');
  }
}

function runPinnedModule(modulePath, cwd, expected, launch) {
  let bytes;
  try {
    const directory = cwd instanceof URL ? fileURLToPath(cwd) : cwd;
    bytes = fs.readFileSync(resolve(directory ?? '.', modulePath));
  } catch (cause) {
    return processResult({ error: moduleError('READ', `Cannot read module ${JSON.stringify(modulePath)}: ${cause.message}`, cause) });
  }
  const actual = createHash('sha256').update(bytes).digest('hex');
  if (actual !== expected) {
    return processResult({ error: moduleError('SHA256_MISMATCH',
      `SHA-256 mismatch for ${JSON.stringify(modulePath)}: expected ${expected}, got ${actual}`) });
  }

  let directory;
  let snapshot;
  let result;
  let launchError;
  try {
    try {
      directory = fs.mkdtempSync(join(resolve(tmpdir()), 'wasmup-module-'));
      snapshot = join(directory, 'module.wasm');
      // The bytes written here are the same buffer that was hashed.
      fs.writeFileSync(snapshot, bytes, { flag: 'wx', mode: 0o600 });
    } catch (cause) {
      result = processResult({ error: moduleError('SNAPSHOT',
        `Cannot create verified snapshot for ${JSON.stringify(modulePath)}: ${cause.message}`, cause) });
      return result;
    }
    result = launch(snapshot);
    return result;
  } catch (error) {
    launchError = error;
    throw error;
  } finally {
    if (directory) {
      try {
        fs.rmSync(snapshot, { force: true });
        fs.rmdirSync(directory);
      } catch (cause) {
        const error = moduleError('SNAPSHOT_CLEANUP', `Cannot remove module snapshot in ${directory}: ${cause.message}`, cause);
        const primary = result?.error ?? launchError;
        const failure = primary
          ? Object.assign(new AggregateError([primary, error], error.message), { code: error.code })
          : error;
        if (!result) throw failure;
        result.error = failure;
      }
    }
  }
}

function moduleError(code, message, cause) {
  return Object.assign(new Error(message, { cause }), { code: 'ERR_WASMUP_MODULE_' + code });
}

// Internal launcher for existing selected CLI paths with their own argument
// layout and stdio policy.
export function runSelectedWasi(wasmtimePath, moduleArgs, options, spawn = spawnSync) {
  assertWasmtimePath(wasmtimePath);
  return launchWasi(wasmtimePath, moduleArgs, options, spawn);
}

function assertWasmtimePath(wasmtimePath) {
  if (typeof wasmtimePath !== 'string' || !isAbsolute(wasmtimePath) ||
      (process.platform === 'win32' && parse(wasmtimePath).root.length === 1)) {
    throw new TypeError('wasmtimePath must be an absolute path to a trusted Wasmtime executable');
  }
}

function launchWasi(wasmtimePath, moduleArgs, { cwd, env, stdio }, spawn, spawnOptions) {
  return processResult(spawn(wasmtimePath, ['run', '-C', 'cache=n', ...moduleArgs], {
    cwd, env, stdio, encoding: 'utf8', ...spawnOptions, shell: false,
  }));
}

function processResult(result) {
  return {
    status: result.status ?? null,
    signal: result.signal ?? null,
    stdout: result.stdout ?? null,
    stderr: result.stderr ?? null,
    error: result.error ?? null,
  };
}
