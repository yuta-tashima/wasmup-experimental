import { spawnSync } from 'node:child_process';
import { copyFileSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { ordinaryPath } from './assemblyscript-single-file.mjs';
import { isPortableArtifactName, literalProjectPathParts, projectToolEnv, projectWorkspace } from './project-build.mjs';
import { selectedTinyGoEnv } from './sandbox-toolchain.mjs';
import { readTinyGoProject } from './tinygo-project.mjs';
import { readWasmSignatures } from './wasm-signatures.mjs';
import { runSelectedWasi } from './runtime.mjs';

export const polyglotManifestName = 'wasmup-polyglot.json';
const manifestFields = ['version', 'cModule', 'cSource', 'cExport', 'rustModule', 'rustSource', 'rustExport',
  'commandModule', 'goMod', 'goSource'];
const wasi = 'wasi_snapshot_preview1';

function parseManifest(content) {
  const manifest = JSON.parse(content);
  const objects = [];
  // Read keys from valid JSON so escaped spellings share a key and sibling
  // objects can use the same field names.
  for (const [token] of content.matchAll(/[{}]|"(?:[^"\\]|\\.)*"\s*:?/g)) {
    if (token === '{') objects.push(new Set());
    else if (token === '}') objects.pop();
    else if (token.endsWith(':')) {
      const field = JSON.parse(token.slice(0, -1));
      const fields = objects.at(-1);
      if (fields.has(field)) throw new Error('Duplicate manifest field: ' + field);
      fields.add(field);
    }
  }
  return manifest;
}

function requireFields(value, fields, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(label + ' must be an object');
  for (const key of Object.keys(value)) {
    if (!fields.includes(key)) throw new Error('Unsupported ' + label + ' field: ' + key);
  }
  for (const key of fields) {
    if (!Object.hasOwn(value, key)) throw new Error('Missing ' + label + ' field: ' + key);
  }
}

function readContract(contract, label) {
  requireFields(contract, ['name', 'params', 'results'], label);
  const { name, params, results } = contract;
  if (typeof name !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) || ['_start', '_initialize'].includes(name)) {
    throw new Error(label + ' name must be a C/Rust identifier other than _start or _initialize');
  }
  if (!Array.isArray(params) || !Array.isArray(results) || results.length > 1 ||
      !params.every(type => type === 'i32') || !results.every(type => type === 'i32')) {
    throw new Error(label + ' requires i32 params and an empty or single i32 result');
  }
  return { name, signature: { params, results } };
}

function readLiteralFile(root, parts, label) {
  let file = root;
  for (const [index, part] of parts.entries()) {
    if (!readdirSync(file).includes(part)) throw new Error(label + ' path must exist with exact spelling: ' + parts.join('/'));
    file = join(file, part);
    ordinaryPath(file, index < parts.length - 1);
  }
  if (lstatSync(file).nlink !== 1) throw new Error(label + ' must have no hard links: ' + file);
  return file;
}

function sourcePath(root, value, label, extension, exactName) {
  const parts = literalProjectPathParts(value, label);
  if (value.includes('\\') || parts.some(part => !part || part === '.')) {
    throw new Error(label + ' must use literal relative path segments separated by /');
  }
  if (exactName ? parts.at(-1) !== exactName : extname(parts.at(-1)) !== extension) {
    throw new Error(label + ' must name ' + (exactName ?? 'a lowercase ' + extension + ' file'));
  }
  return readLiteralFile(root, parts, label);
}

export function readPolyglotProject(input) {
  if (basename(input) !== polyglotManifestName || /[\\/]$/.test(input)) {
    throw new Error('Expected a file named ' + polyglotManifestName);
  }
  const root = dirname(resolve(input));
  ordinaryPath(root, true);
  const file = readLiteralFile(root, [polyglotManifestName], 'Manifest');
  const data = parseManifest(new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(file)));
  requireFields(data, manifestFields, 'manifest');
  if (data.version !== 1) throw new Error('Manifest version must be 1');

  const names = new Set();
  for (const name of [data.cModule, data.rustModule, data.commandModule]) {
    if (!isPortableArtifactName(name) || /^wasi(?:$|[_-])/i.test(name)) {
      throw new Error('Module names must be portable artifact names outside the reserved WASI namespace');
    }
    if (names.has(name.toLowerCase())) throw new Error('Module names must be unique ignoring case: ' + name);
    names.add(name.toLowerCase());
  }
  const c = {
    module: data.cModule, ...readContract(data.cExport, 'cExport'),
    source: sourcePath(root, data.cSource, 'cSource', '.c'),
  };
  const rust = {
    module: data.rustModule, ...readContract(data.rustExport, 'rustExport'),
    source: sourcePath(root, data.rustSource, 'rustSource', '.rs'),
  };
  const goMod = sourcePath(root, data.goMod, 'goMod', '.mod', 'go.mod');
  const goSource = sourcePath(root, data.goSource, 'goSource', '.go', 'main.go');
  if (dirname(goMod) !== dirname(goSource)) throw new Error('go.mod and main.go must be in the same directory');
  readTinyGoProject(goMod);
  return { root, c, rust, command: { module: data.commandModule, goMod, goSource } };
}

function isInside(root, path) {
  const fromRoot = relative(root, path);
  return !isAbsolute(fromRoot) && fromRoot !== '..' && !fromRoot.startsWith('..' + sep);
}

export function polyglotTools(project, selected) {
  if (selected.platform === 'windows-arm64') throw new Error('Native TinyGo is unavailable on Windows ARM64');
  if (!selected.rust || !selected.tinygo) {
    throw new Error('Polyglot projects require --rust-root and --tinygo-root or a combined --selection-file');
  }
  const workspace = projectWorkspace(selected);
  const root = dirname(workspace);
  if (isInside(realpathSync.native(project.root), realpathSync.native(workspace))) {
    throw new Error('Selected build workspace must be outside the polyglot source project');
  }
  const suffix = process.platform === 'win32' ? '.exe' : '';
  const selectedTool = (directory, name) => {
    const path = realpathSync.native(join(directory, name + suffix));
    if (path === root || !isInside(root, path) || !statSync(path).isFile()) {
      throw new Error('Selected executable must be a regular file inside the C/C++ receipt: ' + path);
    }
    return path;
  };
  return {
    workspace,
    clang: selectedTool(join(selected.sdkRoot, 'bin'), 'clang'),
    linker: selectedTool(join(selected.sdkRoot, 'bin'), 'wasm-ld'),
    runtime: selectedTool(selected.runtimeRoot, 'wasmtime'),
  };
}

function requireSignature(actual, expected, label) {
  if (!isDeepStrictEqual(actual, expected)) {
    const format = ({ params, results }) => '(' + params.join(', ') + ') -> (' + results.join(', ') + ')';
    throw new Error(label + ' signature mismatch: expected ' + format(expected) + ', got ' + format(actual));
  }
}

export function checkPolyglotLibrary(bytes, library) {
  const { imports, exports } = readWasmSignatures(bytes);
  if (imports.length) throw new Error('Library must have zero imports');
  const nonMemory = exports.filter(entry => entry.kind !== 'memory');
  const [entry] = nonMemory;
  if (nonMemory.length !== 1 || entry.kind !== 'function' || entry.name !== library.name || exports.length > 2) {
    throw new Error('Library must export only function ' + library.name + ' and optional memory');
  }
  requireSignature(entry.signature, library.signature, library.name);
}

export function checkPolyglotCommand(bytes, libraries) {
  const { imports, exports } = readWasmSignatures(bytes);
  const expected = new Map(libraries.map(library => [library.module, library]));
  for (const entry of imports) {
    if (entry.module === wasi) continue;
    const library = expected.get(entry.module);
    const label = entry.module + '.' + entry.name;
    if (!library || library.name !== entry.name) throw new Error('Unexpected command import: ' + label);
    requireSignature(entry.signature, library.signature, label);
    expected.delete(entry.module);
  }
  if (expected.size) {
    throw new Error('Missing command imports: ' +
      [...expected.values()].map(library => library.module + '.' + library.name).join(', '));
  }
  const start = exports.find(entry => entry.name === '_start');
  if (start?.kind !== 'function') throw new Error('Command must export the _start function');
  requireSignature(start.signature, { params: [], results: [] }, '_start');
}

export function buildPolyglotProject(project, selected, tools, spawn = spawnSync) {
  const { c, rust, command } = project;
  const workspace = mkdtempSync(join(tools.workspace, 'project-polyglot-'));
  const goDir = join(workspace, 'command');
  mkdirSync(goDir);
  copyFileSync(c.source, join(workspace, 'library.c'));
  copyFileSync(rust.source, join(workspace, 'library.rs'));
  copyFileSync(command.goMod, join(goDir, 'go.mod'));
  copyFileSync(command.goSource, join(goDir, 'main.go'));

  const env = { ...projectToolEnv(), TMPDIR: workspace, TMP: workspace, TEMP: workspace };
  const goEnv = {
    ...selectedTinyGoEnv(selected.tinygo, env),
    GO111MODULE: 'on', GOFLAGS: '-mod=readonly', GOVCS: '*:off',
    GOPATH: join(workspace, 'gopath'), GOCACHE: join(workspace, 'gocache'),
    GOMODCACHE: join(workspace, 'gomodcache'), TINYGOCACHE: join(workspace, 'tinygo-cache'),
    HOME: join(workspace, 'home'), USERPROFILE: join(workspace, 'home'),
    LOCALAPPDATA: join(workspace, 'localappdata'), APPDATA: join(workspace, 'appdata'),
    XDG_CACHE_HOME: join(workspace, 'cache'), XDG_CONFIG_HOME: join(workspace, 'config'),
  };
  const cFile = c.module + '.wasm';
  const rustFile = rust.module + '.wasm';
  const commandFile = command.module + '.wasm';
  const compile = (label, tool, args, cwd, env, artifact, validate) => {
    try {
      const result = spawn(tool, args, { cwd, env, shell: false, stdio: 'inherit' });
      if (result.error) throw result.error;
      if (result.signal) throw new Error('terminated by ' + result.signal);
      if (result.status !== 0) throw new Error('compiler exited with status ' + result.status);
      const file = join(workspace, artifact);
      if (!lstatSync(file, { throwIfNoEntry: false })?.isFile()) throw new Error('no regular artifact: ' + file);
      validate(readFileSync(file));
    } catch (error) {
      throw new Error(label + ' (' + artifact + '): ' + error.message, { cause: error });
    }
  };
  compile('C', tools.clang, [
    '--no-default-config', '--target=wasm32-wasip1', '--ld-path=' + tools.linker,
    '-O2', '-ffreestanding', '-nostdlib', '-Wl,--no-entry,--export=' + c.name, 'library.c', '-o', cFile,
  ], workspace, env, cFile, bytes => checkPolyglotLibrary(bytes, c));
  compile('Rust', selected.rust.compiler, [
    '--edition=2024', '--target=wasm32-wasip1', '--crate-type=cdylib',
    '-C', 'opt-level=2', '-C', 'panic=abort',
    // Use the selected SDK linker without the WASI reactor startup object.
    '-C', 'link-self-contained=no', '-C', 'linker=' + tools.linker, '-C', 'link-arg=--no-entry',
    'library.rs', '-o', rustFile,
  ], workspace, env, rustFile, bytes => checkPolyglotLibrary(bytes, rust));
  compile('TinyGo', selected.tinygo.compiler, [
    'build', '-target=wasi', '-no-debug', '-trimpath', '-buildvcs=false', '-o', '../' + commandFile, '.',
  ], goDir, goEnv, commandFile, bytes => checkPolyglotCommand(bytes, [c, rust]));

  return {
    workspace, env, command: commandFile,
    libraries: [{ module: c.module, file: cFile }, { module: rust.module, file: rustFile }],
  };
}

export function runPolyglotProject(build, runtime, guestArgs, spawn = spawnSync) {
  const preloads = build.libraries.flatMap(({ module, file }) => ['--preload', module + '=' + file]);
  const result = runSelectedWasi(runtime, [...preloads, '--', build.command, ...guestArgs], {
    cwd: build.workspace, env: build.env, stdio: 'inherit',
  }, spawn);
  if (result.error) throw result.error;
  if (result.signal) throw new Error('Wasmtime terminated by ' + result.signal);
  if (result.status === null) throw new Error('Wasmtime exited without a status');
  return result.status;
}
