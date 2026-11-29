#!/usr/bin/env node
// Sandbox-only setup preflight. No downloads, extraction, PATH changes, or deletion.
import { existsSync, lstatSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep, win32 } from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const projectRoot = dirname(dirname(fileURLToPath(import.meta.url)));
export const sandboxRoot = join(projectRoot, '.sandbox');
const locations = Object.freeze({
  toolchains: join(sandboxRoot, 'toolchains'),
  workspace: join(sandboxRoot, 'workspace'),
  logs: join(sandboxRoot, 'logs'),
});

export function contained(base, candidate) {
  const diff = relative(resolve(base), resolve(candidate));
  return diff === '' || (diff !== '..' && !diff.startsWith('..' + sep) && !isAbsolute(diff));
}

export function archiveEntryPath(base, entry) {
  if (typeof entry !== 'string' || !entry || entry.includes(String.fromCharCode(0))) throw new Error('Invalid archive entry');
  const normalized = entry.replaceAll('\\', '/');
  if (normalized.startsWith('/') || win32.isAbsolute(normalized) || normalized.includes(':')) {
    throw new Error('Absolute archive entry rejected');
  }
  const segments = normalized.split('/').filter((part, i, all) => !(part === '' && i === all.length - 1));
  if (segments.some(part => !part || part === '.' || part === '..')) throw new Error('Unsafe archive entry rejected');
  const target = resolve(base, ...segments);
  if (!contained(base, target) || target === resolve(base)) throw new Error('Archive entry escapes sandbox');
  return target;
}

function checkLocation(path) {
  if (!contained(projectRoot, path) || !contained(sandboxRoot, path)) throw new Error('Not within project sandbox');
  if (existsSync(path)) {
    if (lstatSync(path).isSymbolicLink()) throw new Error('Symlink directory rejected: ' + path);
    const actual = realpathSync(path);
    if (!contained(realpathSync(projectRoot), actual)) throw new Error('Directory redirects outside project: ' + path);
  }
}

export function prepareSandbox() {
  checkLocation(sandboxRoot);
  if (!existsSync(sandboxRoot)) mkdirSync(sandboxRoot);
  for (const path of Object.values(locations)) {
    checkLocation(path);
    if (!existsSync(path)) mkdirSync(path);
    checkLocation(path);
  }
}

export function plan() {
  return {
    mode: 'read-only-preflight',
    projectRoot,
    sandboxRoot,
    locations: Object.fromEntries(Object.entries(locations).map(([key, path]) => [key, { path, exists: existsSync(path) }])),
    toolchains: {
      'wasi-sdk': { expected: join(locations.toolchains, 'wasi-sdk', 'wasi-sdk-34.0-x86_64-windows', 'bin', 'clang.exe'),
                    installed: existsSync(join(locations.toolchains, 'wasi-sdk', 'wasi-sdk-34.0-x86_64-windows', 'bin', 'clang.exe')) },
      wasmtime: { expected: join(locations.toolchains, 'wasmtime', 'wasmtime-v50.0.1-x86_64-windows', 'wasmtime.exe'),
                  installed: existsSync(join(locations.toolchains, 'wasmtime', 'wasmtime-v50.0.1-x86_64-windows', 'wasmtime.exe')) },
    },
    warning: 'No download, checksum verification, archive extraction, or isolated compilation has been performed.',
  };
}

export function selfTest() {
  prepareSandbox();
  for (const unsafe of ['../escape', '/absolute/file', 'C:/outside', 'ok/../../escape', '..\\escape']) {
    let rejected = false;
    try { archiveEntryPath(locations.toolchains, unsafe); } catch { rejected = true; }
    if (!rejected) throw new Error('Unsafe archive entry accepted: ' + unsafe);
  }
  const safe = archiveEntryPath(locations.toolchains, 'sample/bin/clang.exe');
  if (!contained(locations.toolchains, safe)) throw new Error('Containment check failed');
  const id = randomUUID();
  const fixture = 'wasmup-fixture-' + id + '.txt';
  const files = [join(locations.toolchains, fixture), join(locations.workspace, fixture)];
  for (const file of files) writeFileSync(file, 'WASMUP sandbox fixture: ' + id + '\n', { flag: 'wx' });
  const report = { ...plan(), test: 'PASS', id, fixtureFiles: files, checks: ['path traversal rejected', 'sandbox containment', 'exclusive fixture writes'] };
  const logFile = join(locations.logs, 'setup-selftest-' + id + '.json');
  writeFileSync(logFile, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  return { test: 'PASS', logFile, fixtureFiles: files, warning: report.warning };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const action = process.argv[2] ?? 'plan';
  try {
    if (action === 'plan') console.log(JSON.stringify(plan(), null, 2));
    else if (action === 'self-test') console.log(JSON.stringify(selfTest(), null, 2));
    else { console.error('Usage: node scripts/sandbox-preflight.mjs [plan|self-test]'); process.exitCode = 2; }
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
