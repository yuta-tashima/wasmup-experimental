import { spawnSync } from 'node:child_process';
import { lstatSync, mkdtempSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, extname, join, resolve, sep } from 'node:path';

const fields = new Set(['version', 'name', 'language', 'sources', 'includeDirs']);
const deviceName = /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]|conin\$|conout\$)(?:\.|$)/i;

export function isPortableArtifactName(name) {
  return typeof name === 'string' && /^[a-z0-9][a-z0-9_-]*$/i.test(name) && !deviceName.test(name);
}

export function literalProjectPathParts(value, label) {
  const parts = typeof value === 'string' ? value.split(/[/\\]/) : [];
  if (!parts[0] || /[<>:"|?*\x00-\x1f]/.test(value) ||
      parts.some(part => part === '..' || deviceName.test(part) || (part !== '.' && /[. ]$/.test(part)))) {
    throw new Error(label + ' must be a relative literal path without traversal');
  }
  return parts;
}

function projectPath(root, value, label) {
  const parts = literalProjectPathParts(value, label);
  const prefix = root.endsWith(sep) ? root : root + sep;
  let path = root;
  for (const part of parts) {
    if (!part || part === '.') continue;
    try {
      path = realpathSync.native(join(path, part));
    } catch {
      throw new Error(label + ' cannot be resolved: ' + value);
    }
    if (path !== root && !path.startsWith(prefix)) throw new Error(label + ' escapes the project directory: ' + value);
  }
  return path;
}

export function parseProjectManifest(content, allowedFields) {
  const data = JSON.parse(content);
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('Manifest must be a JSON object');
  }
  // JSON.parse accepts repeated keys. Read key tokens from the validated JSON
  // before checking field values so an earlier value cannot be silently replaced.
  const keys = new Set();
  for (const [token] of content.matchAll(/"(?:[^"\\]|\\.)*"\s*:?/g)) {
    if (!token.endsWith(':')) continue;
    const field = JSON.parse(token.slice(0, -1));
    if (!allowedFields.has(field)) throw new Error('Unsupported manifest field: ' + field);
    if (keys.has(field)) throw new Error('Duplicate manifest field: ' + field);
    keys.add(field);
  }
  return data;
}

export function readProjectManifest(input) {
  const file = resolve(input);
  if (basename(file) !== 'wasmup.json') throw new Error('Expected a file named wasmup.json');
  const root = realpathSync.native(dirname(file));
  const manifest = projectPath(root, 'wasmup.json', 'Manifest');
  if (!statSync(manifest).isFile()) throw new Error('Manifest must be a regular file');
  const content = readFileSync(manifest, 'utf8').replace(/^\uFEFF/, '');
  const data = parseProjectManifest(content, fields);
  const { version, name, language, sources, includeDirs = [] } = data;
  if (version !== 1) throw new Error('Manifest version must be 1');
  if (!isPortableArtifactName(name)) {
    throw new Error('Manifest name must be a portable artifact name');
  }
  if (language !== 'c' && language !== 'cpp') throw new Error('Manifest language must be c or cpp');
  if (!Array.isArray(sources) || !sources.length) throw new Error('Manifest sources must be a nonempty array');
  if (!Array.isArray(includeDirs)) throw new Error('Manifest includeDirs must be an array');

  const extension = '.' + language;
  const seen = new Set();
  const sourceFiles = sources.map((source, index) => {
    const label = 'sources[' + index + ']';
    if (typeof source !== 'string' || !source.endsWith(extension)) {
      throw new Error(label + ' must name a ' + extension + ' file');
    }
    const path = projectPath(root, source, label);
    const info = statSync(path, { bigint: true });
    if (!info.isFile() || extname(path) !== extension) {
      throw new Error(label + ' must resolve to a regular ' + extension + ' file');
    }
    const identity = info.ino ? info.dev + ':' + info.ino : path;
    if (seen.has(identity)) throw new Error('Duplicate source: ' + source);
    seen.add(identity);
    return path;
  });
  const includes = includeDirs.map((includeDir, index) => {
    const label = 'includeDirs[' + index + ']';
    const path = projectPath(root, includeDir, label);
    if (!statSync(path).isDirectory()) throw new Error(label + ' must resolve to a directory');
    return path;
  });
  return { root, name, language, sources: sourceFiles, includeDirs: includes };
}

export function buildProject(project, selected, compiler, spawn = spawnSync) {
  const sysroot = join(selected.sdkRoot, 'share', 'wasi-sysroot');
  const linker = join(dirname(compiler), 'wasm-ld' + extname(compiler));
  for (const tool of [compiler, linker]) {
    if (!statSync(tool).isFile()) throw new Error('Selected tool must be a regular file: ' + tool);
  }
  if (!statSync(sysroot).isDirectory()) throw new Error('Selected WASI sysroot must be a directory: ' + sysroot);
  const buildDir = mkdtempSync(join(projectWorkspace(selected), 'project-'));
  const out = join(buildDir, project.name + '.wasm');
  const args = [
    '--no-default-config', '--target=wasm32-wasip1', '--sysroot=' + sysroot, '-fuse-ld=' + linker,
    ...project.includeDirs.flatMap(path => ['-I', path]),
    ...project.sources, '-o', out,
  ];
  // Keep platform process lookup intact and ignore inherited Clang and LLD overrides.
  const env = projectToolEnv('PATH');
  Object.assign(env, { TMPDIR: buildDir, TMP: buildDir, TEMP: buildDir });
  const result = spawn(compiler, args, { cwd: buildDir, stdio: 'inherit', shell: false, env });
  return projectBuildResult(result, out, 'Compiler');
}

export function projectWorkspace(selected) {
  const workspace = join(realpathSync.native(selected.root), 'workspace');
  if (!lstatSync(workspace).isDirectory()) throw new Error('Selected workspace must be a regular directory');
  return workspace;
}

export function projectToolEnv(...extraKeys) {
  return Object.fromEntries(Object.entries(process.env)
    .filter(([key]) => ['SYSTEMROOT', 'WINDIR', ...extraKeys].includes(key.toUpperCase())));
}

export function projectBuildResult(result, out, tool) {
  if (result.error) throw result.error;
  if (result.signal) throw new Error(tool + ' terminated by ' + result.signal);
  if (result.status !== 0) return result.status ?? 1;
  if (!lstatSync(out, { throwIfNoEntry: false })?.isFile() || !WebAssembly.validate(readFileSync(out))) {
    throw new Error(tool + ' did not produce a valid WebAssembly module: ' + out);
  }
  return out;
}
