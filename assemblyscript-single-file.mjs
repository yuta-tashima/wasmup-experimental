import { spawnSync } from 'node:child_process';
import {
  accessSync, closeSync, constants, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync,
  readdirSync, readSync, realpathSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import { machine } from 'node:os';
import { basename, dirname, extname, isAbsolute, join, parse, relative, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { projectToolEnv } from './project-build.mjs';

const windows = process.platform === 'win32';
const manifests = new URL('./scripts/assemblyscript-toolchain/', import.meta.url);
const compileFlags = ['--runtime', 'stub', '--use', 'abort=', '--exportStart', '_start'];

function absoluteLocalPath(path) {
  return typeof path === 'string' && isAbsolute(path) && resolve(path) === path &&
    !path.includes('\0') && (!windows || (/^[a-z]:\\/i.test(path) && !path.slice(2).includes(':')));
}

export function ordinaryPath(path, directory = false) {
  if (!absoluteLocalPath(path)) throw new Error('Expected an absolute local path: ' + path);
  const info = lstatSync(path);
  if (!(directory ? info.isDirectory() : info.isFile()) || relative(path, realpathSync.native(path))) {
    throw new Error('Unexpected file type or redirected path: ' + path);
  }
  for (let parent = dirname(path); parent !== parse(parent).root; parent = dirname(parent)) {
    if (!lstatSync(parent).isDirectory()) throw new Error('Redirected directory: ' + parent);
  }
}

function recordedPath(value, expected) {
  return absoluteLocalPath(value) && !relative(expected, value);
}

function windowsHostArch() {
  // x64 emulation shares System32 on ARM64. The kernel's PE header gives the
  // native machine even when Node's os.machine() sees the emulated architecture.
  // https://learn.microsoft.com/en-us/windows/arm/apps-on-arm-x86-emulation
  const systemRoot = process.env.SystemRoot;
  if (!absoluteLocalPath(systemRoot)) throw new Error('Expected an absolute Windows SystemRoot');
  const fd = openSync(join(systemRoot, 'System32', 'ntoskrnl.exe'), 'r');
  try {
    const dos = Buffer.alloc(64);
    const pe = Buffer.alloc(6);
    if (readSync(fd, dos, 0, dos.length, 0) === dos.length && dos.toString('ascii', 0, 2) === 'MZ' &&
        readSync(fd, pe, 0, pe.length, dos.readUInt32LE(60)) === pe.length && pe.readUInt32LE(0) === 0x4550) {
      return { 0x8664: 'x64', 0xaa64: 'arm64' }[pe.readUInt16LE(4)];
    }
  } finally {
    closeSync(fd);
  }
}

function nativeHost() {
  const { platform, arch } = process;
  if (!['win32', 'linux', 'darwin'].includes(platform) || !['x64', 'arm64'].includes(arch)) {
    throw new Error('Unsupported AssemblyScript host: ' + platform + '/' + arch);
  }
  const nativeArch = windows ? windowsHostArch() : { x86_64: 'x64', aarch64: 'arm64', arm64: 'arm64' }[machine()];
  if (nativeArch !== arch) throw new Error('AssemblyScript selection requires native Node.js');
  if (platform === 'darwin' && arch === 'x64') {
    const probe = spawnSync('/usr/sbin/sysctl', ['-in', 'sysctl.proc_translated'], {
      encoding: 'utf8', shell: false, env: { PATH: '' },
    });
    if (probe.error) throw probe.error;
    if (probe.status !== 0 || probe.stdout.trim() === '1') throw new Error('AssemblyScript selection requires native Node.js');
  }
  return {
    host: platform + '/' + arch,
    cPlatform: { win32: arch === 'arm64' ? 'windows-arm64' : undefined,
      linux: 'linux-' + arch, darwin: 'macos-' + arch }[platform],
  };
}

function versionAtLeast(version, major) {
  const match = typeof version === 'string' && /^([0-9]+)\.[0-9]+\.[0-9]+$/.exec(version);
  return !!match && match[0] === version && Number(match[1]) >= major;
}

function assertPackageTree(directory) {
  for (const name of readdirSync(directory)) {
    const file = join(directory, name);
    const info = lstatSync(file);
    if (name.toLowerCase() === 'node_modules' || !(info.isDirectory() || (info.isFile() && info.nlink === 1)) ||
        relative(file, realpathSync.native(file))) {
      throw new Error('Unexpected nested package or redirected package path: ' + file);
    }
    if (info.isDirectory()) assertPackageTree(file);
  }
}

export function withAssemblyScript(selected, directory) {
  if (!selected || selected.assemblyScript) throw new Error('AssemblyScript requires one C/C++ toolchain selection');
  const { host, cPlatform } = nativeHost();
  if (selected.platform !== cPlatform) throw new Error('AssemblyScript and C/C++ selections must match the host');

  const root = resolve(directory);
  const receipt = join(root, 'result.json');
  ordinaryPath(receipt);
  const report = JSON.parse(readFileSync(receipt, 'utf8'));
  const project = join(root, 'toolchain');
  const modules = join(project, 'node_modules');
  const compiler = join(modules, 'assemblyscript', 'bin', 'asc.js');
  const module = join(root, 'smoke', 'hello.wasm');
  const readManifest = path => readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
  const pinnedLock = readManifest(new URL('package-lock.json', manifests));
  const lock = JSON.parse(pinnedLock);
  const packages = Object.entries(lock.packages[''].dependencies).map(([name, version]) => {
    const { integrity, resolved } = lock.packages['node_modules/' + name];
    return { name, version, integrity, resolved };
  });
  const version = lock.packages[''].dependencies.assemblyscript;
  const node = process.execPath;
  const nodeVersion = process.versions.node;
  if (report?.status !== 'PASS' || report.schemaVersion !== 1 || report.host !== host || report.target !== 'wasm32-wasi' ||
      report.version !== version || report.versionOutput !== 'Version ' + version ||
      !recordedPath(report.run, root) || !recordedPath(report.compiler, compiler) || !recordedPath(report.module, module) ||
      report.smoke !== 'compiled and validated WASI Preview 1 WebAssembly' ||
      !absoluteLocalPath(report.npmCli) || basename(report.npmCli) !== 'npm-cli.js' || !versionAtLeast(report.npmVersion, 10) ||
      !Array.isArray(report.packages) || report.packages.length !== packages.length ||
      !packages.every(pin => report.packages.some(pkg => isDeepStrictEqual(pin, pkg)))) {
    throw new Error('Expected a successful pinned AssemblyScript installer receipt for this host and run directory');
  }
  if (!recordedPath(report.node, node) || basename(report.node) !== (windows ? 'node.exe' : 'node') ||
      report.nodeVersion !== nodeVersion || !versionAtLeast(nodeVersion, 20)) {
    throw new Error('Use the same native Node.js (path and version, >=20) recorded in the AssemblyScript installer receipt');
  }
  ordinaryPath(node);
  ordinaryPath(module);
  ordinaryPath(compiler);
  for (const [name, expected] of [['package.json', readManifest(new URL('package.json', manifests))], ['package-lock.json', pinnedLock]]) {
    const file = join(project, name);
    ordinaryPath(file);
    if (readManifest(file) !== expected) {
      throw new Error('Installed AssemblyScript manifest differs from the checked-in ' + name);
    }
  }
  const entries = readdirSync(modules).filter(name => name !== '.package-lock.json').sort();
  if (!isDeepStrictEqual(entries, packages.map(pin => pin.name).sort())) {
    throw new Error('Expected only the three pinned AssemblyScript packages in node_modules');
  }
  const npmLock = join(modules, '.package-lock.json');
  if (lstatSync(npmLock, { throwIfNoEntry: false })) ordinaryPath(npmLock);
  for (const { name, version } of packages) {
    const installed = join(modules, name);
    ordinaryPath(installed, true);
    assertPackageTree(installed);
    const metadata = JSON.parse(readFileSync(join(installed, 'package.json'), 'utf8'));
    if (metadata?.name !== name || metadata.version !== version) {
      throw new Error('Installed package does not match ' + name + '@' + version);
    }
  }

  ordinaryPath(join(selected.root, 'result.json'));
  const workspace = join(selected.root, 'workspace');
  ordinaryPath(workspace, true);
  const runtime = join(selected.runtimeRoot, windows ? 'wasmtime.exe' : 'wasmtime');
  ordinaryPath(runtime);
  accessSync(runtime, constants.X_OK);
  return { ...selected, assemblyScript: { compiler, version, workspace } };
}

function isolatedWorkspace(workspace, prefix) {
  const cwd = mkdtempSync(join(workspace, prefix));
  const env = { ...(windows ? projectToolEnv() : {}), PATH: '' };
  const locations = {
    home: ['HOME', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA'],
    cache: ['XDG_CACHE_HOME'], config: ['XDG_CONFIG_HOME'], data: ['XDG_DATA_HOME'],
    tmp: ['TEMP', 'TMP', 'TMPDIR'],
  };
  for (const [name, keys] of Object.entries(locations)) {
    const folder = join(cwd, name);
    mkdirSync(folder, { mode: 0o700 });
    for (const key of keys) env[key] = folder;
  }
  return { cwd, env };
}

export function checkAssemblyScriptVersion(assemblyScript, spawn = spawnSync) {
  const { compiler, version, workspace } = assemblyScript;
  // Keep transient version probes outside the retained single-file build namespace.
  // Single-file and project commands can probe the same selection concurrently.
  const { cwd, env } = isolatedWorkspace(workspace, 'probe-as-');
  try {
    const probe = spawn(process.execPath, [compiler, '--version'], { cwd, env, encoding: 'utf8', shell: false });
    if (probe.error) throw probe.error;
    if (probe.status !== 0 || probe.stdout?.trim() !== 'Version ' + version) {
      throw new Error('Expected selected compiler to report AssemblyScript ' + version);
    }
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

// https://github.com/WebAssembly/WASI/blob/snapshot-01/phases/snapshot/witx/wasi_snapshot_preview1.witx
const wasiFunctions = new Set(`args_get args_sizes_get environ_get environ_sizes_get clock_res_get clock_time_get
  fd_advise fd_allocate fd_close fd_datasync fd_fdstat_get fd_fdstat_set_flags fd_fdstat_set_rights
  fd_filestat_get fd_filestat_set_size fd_filestat_set_times fd_pread fd_prestat_get fd_prestat_dir_name fd_pwrite
  fd_read fd_readdir fd_renumber fd_seek fd_sync fd_tell fd_write path_create_directory path_filestat_get
  path_filestat_set_times path_link path_open path_readlink path_remove_directory path_rename path_symlink
  path_unlink_file poll_oneoff proc_exit proc_raise sched_yield random_get sock_accept sock_recv sock_send sock_shutdown`.split(/\s+/));

function validateModule(file) {
  const info = lstatSync(file, { throwIfNoEntry: false });
  if (!info?.isFile() || info.nlink !== 1 || relative(file, realpathSync.native(file))) {
    throw new Error('Expected a regular AssemblyScript WebAssembly output: ' + file);
  }
  const module = new WebAssembly.Module(readFileSync(file));
  const exports = WebAssembly.Module.exports(module);
  if (!exports.some(({ name, kind }) => name === 'memory' && kind === 'memory') ||
      !exports.some(({ name, kind }) => name === '_start' && kind === 'function')) {
    throw new Error('Expected AssemblyScript WebAssembly to export memory and _start');
  }
  if (WebAssembly.Module.imports(module).some(({ module, name, kind }) =>
    module !== 'wasi_snapshot_preview1' || kind !== 'function' || !wasiFunctions.has(name))) {
    throw new Error('Expected only WASI Preview 1 function imports in AssemblyScript WebAssembly');
  }
}

export function buildAssemblyScript(file, assemblyScript, spawn = spawnSync) {
  if (!isAbsolute(file) || extname(file) !== '.ts' || !statSync(file).isFile()) {
    throw new Error('Expected a regular AssemblyScript .ts source file');
  }
  const outputName = basename(file, extname(file)) + '.wasm';
  return compileAssemblyScript(file, assemblyScript, { prefix: 'as-', outputName }, spawn);
}

export function compileAssemblyScript(file, assemblyScript, { prefix, outputName }, spawn) {
  const { cwd, env } = isolatedWorkspace(assemblyScript.workspace, prefix);
  const out = join(cwd, outputName);
  const config = join(cwd, 'asconfig.json');
  writeFileSync(config, '{}\n', { flag: 'wx' });
  const result = spawn(process.execPath, [assemblyScript.compiler, file, '--outFile', out, '--config', config, ...compileFlags],
    { cwd, env, stdio: ['ignore', 'inherit', 'inherit'], shell: false });
  if (result.error) throw result.error;
  if (result.signal) throw new Error('AssemblyScript compiler terminated by ' + result.signal);
  if (result.status !== 0) return { moduleFile: result.status ?? 1, env };
  validateModule(out);
  return { moduleFile: out, env };
}
