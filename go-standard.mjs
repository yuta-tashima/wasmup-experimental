// Explicit, offline WASI Preview 1 builds with the upstream Go compiler.
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { projectBuildResult, projectToolEnv, projectWorkspace } from './project-build.mjs';
import { readTinyGoProject } from './tinygo-project.mjs';

const pins = JSON.parse(readFileSync(new URL('./scripts/official-pins-go.json', import.meta.url), 'utf8'));
export const standardGoVersion = pins.version;

function plainDirectory(path) {
  const info = lstatSync(path, { throwIfNoEntry: false });
  if (!info?.isDirectory() || info.isSymbolicLink()) throw new Error('Expected a regular directory: ' + path);
  return realpathSync.native(path);
}
function plainFile(path) {
  const info = lstatSync(path, { throwIfNoEntry: false });
  if (!info?.isFile() || info.isSymbolicLink()) throw new Error('Expected a regular file: ' + path);
  return realpathSync.native(path);
}
function inside(parent, child) {
  const rel = relative(parent, child);
  return !rel || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep));
}
export function standardGoEnv(tool, cache, buildDir, moduleMode) {
  return {
    ...projectToolEnv(),
    GOROOT: tool.root, GOENV: 'off', GOTOOLCHAIN: 'local',
    GOOS: 'wasip1', GOARCH: 'wasm', CGO_ENABLED: '0',
    GOWORK: 'off', GO111MODULE: moduleMode ? 'on' : 'off',
    GOPROXY: 'off', GOSUMDB: 'off', GOVCS: '*:off',
    GOFLAGS: moduleMode ? '-mod=readonly' : '',
    GOCACHE: join(cache, 'build'), GOPATH: join(cache, 'gopath'),
    GOMODCACHE: join(cache, 'modules'), GOTMPDIR: buildDir,
    TMPDIR: buildDir, TMP: buildDir, TEMP: buildDir,
  };
}

export function selectStandardGo(input, spawn = spawnSync) {
  if (!isAbsolute(input)) throw new Error('--go-root requires an absolute upstream Go SDK directory');
  const root = plainDirectory(input);
  const os = { win32: 'windows', linux: 'linux', darwin: 'darwin' }[process.platform];
  const arch = { x64: 'amd64', arm64: 'arm64' }[process.arch];
  if (!os || !arch) throw new Error('Unsupported standard Go host');
  const bin = plainDirectory(join(root, 'bin'));
  const compiler = plainFile(join(bin, 'go' + (os === 'windows' ? '.exe' : '')));
  plainDirectory(join(root, 'src'));
  const result = spawn(compiler, ['version'], {
    encoding: 'utf8', shell: false, timeout: 15000,
    env: { ...projectToolEnv(), GOROOT: root, GOENV: 'off', GOTOOLCHAIN: 'local' },
  });
  const expected = 'go version go' + standardGoVersion + ' ' + os + '/' + arch;
  if (result.error || result.status !== 0 || result.stdout?.trim() !== expected) {
    throw new Error('Expected ' + expected + ' from the selected Go SDK');
  }
  return { root, compiler, version: standardGoVersion };
}

// Easy Setup accepts an installer receipt, never an arbitrary SDK path.
export function standardGoSdkFromReceipt(input) {
  const run = plainDirectory(resolve(input));
  const receipt = JSON.parse(readFileSync(plainFile(join(run, 'result.json')), 'utf8'));
  const host = process.platform + '/' + process.arch;
  const asset = pins.hosts[host];
  if (!asset || receipt.schemaVersion !== 1 || receipt.status !== 'PASS' ||
      receipt.host !== host || receipt.version !== standardGoVersion ||
      receipt.sdkRoot !== 'tools/go/go' || receipt.asset?.archive !== asset.archive ||
      receipt.asset?.sha256 !== asset.sha256 || !Number.isSafeInteger(receipt.asset?.entries) ||
      receipt.asset.entries < 1) throw new Error('Expected a successful pinned standard Go installer receipt');
  let sdk = run;
  for (const name of ['tools', 'go', 'go']) sdk = plainDirectory(join(sdk, name));
  if (!inside(run, sdk)) throw new Error('Standard Go SDK escaped installer run');
  return sdk;
}

function getCache(workspace) {
  const cache = join(workspace, 'go-standard-cache-' + standardGoVersion);
  if (!existsSync(cache)) mkdirSync(cache);
  plainDirectory(cache);
  for (const name of ['build', 'gopath', 'modules']) {
    const path = join(cache, name);
    if (!existsSync(path)) mkdirSync(path);
    plainDirectory(path);
  }
  return cache;
}

export function buildStandardGo(input, selected, tool, { project = false, spawn = spawnSync } = {}) {
  const source = project ? readTinyGoProject(input).root : plainFile(resolve(input));
  if (!project && extname(source).toLowerCase() !== '.go') throw new Error('Expected a Go source file');
  const cwd = project ? source : dirname(source);
  const workspace = projectWorkspace(selected);
  if (project && (inside(cwd, workspace) || inside(cwd, tool.root))) {
    throw new Error('Selected workspace and Go SDK must be outside the source project');
  }
  const cache = getCache(workspace);
  const buildDir = mkdtempSync(join(workspace, 'go-standard-'));
  const output = join(buildDir, project ? 'main.wasm' : basename(source, extname(source)) + '.wasm');
  const result = spawn(tool.compiler, [
    'build', '-trimpath', '-buildvcs=false', '-ldflags=-s -w', '-o', output, project ? '.' : source,
  ], {
    cwd, stdio: 'inherit', shell: false, env: standardGoEnv(tool, cache, buildDir, project),
  });
  return projectBuildResult(result, output, 'Standard Go');
}
