import { spawnSync } from 'node:child_process';
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { isPortableArtifactName, projectBuildResult, projectToolEnv, projectWorkspace } from './project-build.mjs';

const textFields = new Set(['name', 'version', 'edition', 'rust-version', 'description', 'license']);
const target = 'wasm32-wasip1';

function requireFile(path, label) {
  if (!lstatSync(path, { throwIfNoEntry: false })?.isFile()) {
    throw new Error(label + ' must be an existing regular file: ' + path);
  }
}

function rejectCargoAncestors(directory, checkWorkspace = false) {
  for (let path = directory; ; path = dirname(path)) {
    for (const file of ['config', 'config.toml']) {
      const config = join(path, '.cargo', file);
      if (lstatSync(config, { throwIfNoEntry: false })) throw new Error('Cargo configuration is unsupported: ' + config);
    }
    if (checkWorkspace && path !== directory && lstatSync(join(path, 'Cargo.toml'), { throwIfNoEntry: false })) {
      throw new Error('Cargo packages nested under another Cargo.toml are unsupported: ' + path);
    }
    if (dirname(path) === path) break;
  }
}

// Recognize only the supported manifest subset before handing the original
// files to Cargo. Cargo remains responsible for TOML and lockfile semantics.
function readPackage(manifest) {
  const tables = new Set();
  const fields = new Map();
  let table;
  const content = readFileSync(manifest, 'utf8').replace(/^\uFEFF/, '');
  for (const [index, line] of content.split(/\r?\n/).entries()) {
    if (/^[ \t]*(?:#.*)?$/.test(line)) continue;
    const header = /^[ \t]*\[(package|dependencies)\][ \t]*(?:#.*)?$/.exec(line);
    if (header && !tables.has(header[1])) {
      table = header[1];
      tables.add(table);
      continue;
    }
    const assignment = /^[ \t]*([a-z-]+)[ \t]*=[ \t]*(?:"([^"\\\x00-\x1f]*)"|'([^'\x00-\x1f]*)'|(true|false))[ \t]*(?:#.*)?$/.exec(line);
    if (table !== 'package' || !assignment) {
      throw new Error('Unsupported Cargo.toml syntax or table at line ' + (index + 1) +
        '; only [package] and an empty [dependencies] are supported');
    }
    const [, key, basic, literal, boolean] = assignment;
    const string = basic ?? literal;
    const allowed = (textFields.has(key) && string !== undefined) ||
      (key === 'publish' && boolean !== undefined) || (key === 'build' && boolean === 'false');
    if (!allowed || fields.has(key)) throw new Error('Unsupported or duplicate Cargo package field: ' + key);
    fields.set(key, string ?? boolean);
  }
  const name = fields.get('name');
  if (!isPortableArtifactName(name)) {
    throw new Error('Cargo package name must be a portable artifact name');
  }
  if (!fields.get('version')) throw new Error('Cargo package version is required');
  return name;
}

export function readCargoProject(input) {
  const file = resolve(input);
  if (basename(file) !== 'Cargo.toml') throw new Error('Expected a file named Cargo.toml');
  const root = realpathSync.native(dirname(file));
  const manifest = join(root, 'Cargo.toml');
  requireFile(manifest, 'Cargo.toml');
  const name = readPackage(manifest);
  requireFile(join(root, 'Cargo.lock'), 'Cargo.lock');
  if (!lstatSync(join(root, 'src'), { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error('Cargo package requires a regular src directory');
  }
  requireFile(join(root, 'src', 'main.rs'), 'src/main.rs');
  for (const path of ['build.rs', 'src/lib.rs', 'src/bin', 'examples', 'tests', 'benches']) {
    if (lstatSync(join(root, path), { throwIfNoEntry: false })) {
      throw new Error('Cargo package must have only the default binary and no build scripts; unsupported path: ' + path);
    }
  }
  rejectCargoAncestors(root, true);
  return { root, manifest, name };
}

export function buildCargoProject(project, selected, spawn = spawnSync) {
  const rustc = selected.rust.compiler;
  const cargo = join(dirname(rustc), 'cargo' + extname(rustc));
  requireFile(cargo, 'Selected Cargo');
  const workspace = projectWorkspace(selected);
  const fromSource = relative(project.root, workspace);
  if (!fromSource || (fromSource !== '..' && !fromSource.startsWith('..' + sep) && !isAbsolute(fromSource))) {
    throw new Error('Selected build workspace must be outside the Cargo source project');
  }
  rejectCargoAncestors(workspace);
  const buildDir = mkdtempSync(join(workspace, 'project-'));
  const cargoHome = join(buildDir, 'cargo-home');
  mkdirSync(cargoHome);
  const targetDir = join(buildDir, 'target');
  const env = {
    ...projectToolEnv(),
    PATH: '', CARGO_HOME: cargoHome, RUSTC: rustc,
    TMPDIR: buildDir, TMP: buildDir, TEMP: buildDir,
  };
  const args = [
    'build', '--manifest-path', project.manifest, '--target', target,
    '--locked', '--offline', '--target-dir', targetDir,
  ];
  const result = spawn(cargo, args, { cwd: buildDir, stdio: 'inherit', shell: false, env });
  const out = join(targetDir, target, 'debug', project.name + '.wasm');
  return projectBuildResult(result, out, 'Cargo');
}
