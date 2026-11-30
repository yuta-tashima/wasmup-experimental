import { spawnSync } from 'node:child_process';
import { accessSync, constants, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { machine } from 'node:os';
import { basename, extname, isAbsolute, join, relative, resolve } from 'node:path';
import { projectBuildResult, projectToolEnv, projectWorkspace } from './project-build.mjs';
import { zigPlan } from './zig-plan.mjs';

function nativeZigPlan() {
  const plan = zigPlan(`${process.platform}/${process.arch}`);
  const arch = { x86_64: 'x64', amd64: 'x64', aarch64: 'arm64', arm64: 'arm64' }[machine().toLowerCase()];
  if (arch !== process.arch) throw new Error('Zig selection requires native Node.js');
  if (process.platform === 'darwin' && process.arch === 'x64') {
    const probe = spawnSync('/usr/sbin/sysctl', ['-in', 'sysctl.proc_translated'], { encoding: 'utf8', shell: false });
    if (probe.error) throw probe.error;
    if (probe.stdout?.trim() === '1') throw new Error('Zig selection requires native Node.js');
  }
  return plan;
}

function ordinaryPath(path, directory = false) {
  const info = lstatSync(path);
  if (!(directory ? info.isDirectory() : info.isFile())) {
    throw new Error('Unexpected file type or redirected Zig path: ' + path);
  }
  const canonical = realpathSync.native(path);
  if (relative(path, canonical)) throw new Error('Redirected Zig path: ' + path);
  return canonical;
}

function recordedPath(value, expected) {
  return typeof value === 'string' && isAbsolute(value) && resolve(value) === value && !relative(expected, value);
}

export function zigToolchain(directory) {
  const plan = nativeZigPlan();
  const root = ordinaryPath(resolve(directory), true);
  const receipt = ordinaryPath(join(root, 'result.json'));
  const tools = join(root, 'tools', plan.asset.directory);
  const compiler = join(tools, process.platform === 'win32' ? 'zig.exe' : 'zig');
  const report = JSON.parse(readFileSync(receipt, 'utf8'));
  if (report?.status !== 'PASS' || report.host !== plan.host || report.target !== plan.target ||
      report.version !== plan.version || report.versionOutput !== plan.version ||
      !recordedPath(report.run, root) || !recordedPath(report.compiler, compiler) ||
      !recordedPath(report.module, join(root, 'hello.wasm')) ||
      !Number.isSafeInteger(report.entries) || report.entries <= 0 ||
      report.smoke !== 'compiled and validated WASI Preview 1 WebAssembly' ||
      !Object.entries(plan.asset).every(([key, value]) => report.asset?.[key] === value)) {
    throw new Error('Expected a successful pinned Zig installer receipt for this host and run directory');
  }
  ordinaryPath(join(tools, 'lib'), true);
  ordinaryPath(compiler);
  accessSync(compiler, constants.X_OK);
  const platform = { win32: process.arch === 'arm64' ? 'windows-arm64' : undefined,
    linux: 'linux-' + process.arch, darwin: 'macos-' + process.arch }[process.platform];
  return { root, compiler, platform, version: plan.version, target: plan.target };
}

export function withZig(selected, directory) {
  if (!selected || selected.zig) throw new Error('Zig requires one C/C++ toolchain selection');
  const zig = zigToolchain(directory);
  if (zig.platform !== selected.platform) throw new Error('Zig and C/C++ selections must match the host');
  return { ...selected, zig };
}

export function checkZigVersion(zig, spawn = spawnSync) {
  const probe = spawn(zig.compiler, ['version'], {
    cwd: zig.root, encoding: 'utf8', shell: false, env: { ...projectToolEnv(), PATH: '' },
  });
  if (probe.error) throw probe.error;
  if (probe.status !== 0 || probe.stdout?.trim() !== zig.version) {
    throw new Error('Expected selected compiler to report Zig ' + zig.version);
  }
}

export function zigBuildWorkspace(workspace, prefix) {
  const directory = mkdtempSync(join(workspace, prefix));
  const locations = {
    HOME: 'home', USERPROFILE: 'home', LOCALAPPDATA: 'home', APPDATA: 'home',
    XDG_CACHE_HOME: 'cache', XDG_CONFIG_HOME: 'config', XDG_DATA_HOME: 'data',
    TEMP: 'tmp', TMP: 'tmp', TMPDIR: 'tmp',
    ZIG_LOCAL_CACHE_DIR: 'local-cache', ZIG_GLOBAL_CACHE_DIR: 'global-cache',
  };
  for (const name of new Set(Object.values(locations))) mkdirSync(join(directory, name), { mode: 0o700 });
  const env = { ...projectToolEnv(), PATH: '' };
  for (const [key, name] of Object.entries(locations)) env[key] = join(directory, name);
  return { directory, env };
}

export function buildZig(file, selected, adapter, spawn = spawnSync) {
  if (!isAbsolute(file) || !statSync(file).isFile()) throw new Error('Expected a regular Zig source file');
  const { directory: cwd, env } = zigBuildWorkspace(projectWorkspace(selected), 'zig-');
  const out = join(cwd, basename(file, extname(file)) + '.wasm');
  const result = spawn(selected.zig.compiler, [
    ...adapter.args(out), '--cache-dir', env.ZIG_LOCAL_CACHE_DIR, '--global-cache-dir', env.ZIG_GLOBAL_CACHE_DIR,
  ], { cwd, env, stdio: 'inherit', shell: false });
  return { moduleFile: projectBuildResult(result, out, 'Zig compiler'), env };
}
