import { spawnSync } from 'node:child_process';
import { accessSync, constants, readFileSync, readdirSync } from 'node:fs';
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { compileAssemblyScript, ordinaryPath } from './assemblyscript-single-file.mjs';
import { literalProjectPathParts, parseProjectManifest } from './project-build.mjs';

const manifestName = 'wasmup-as.json';
const fields = new Set(['version', 'entry']);

export function readAssemblyScriptProject(input) {
  if (basename(input) !== manifestName || /[\\/]$/.test(input)) {
    throw new Error('Expected a file named ' + manifestName);
  }
  const manifest = resolve(input);
  ordinaryPath(manifest);
  const root = dirname(manifest);
  if (!readdirSync(root).includes(manifestName)) throw new Error('Expected a file named ' + manifestName);
  const content = new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(manifest));
  const data = parseProjectManifest(content, fields);
  if (data.version !== 1) throw new Error('Manifest version must be 1');
  const parts = literalProjectPathParts(data.entry, 'Manifest entry');
  if (extname(parts.at(-1)) !== '.ts') throw new Error('Manifest entry must name a .ts file');
  const entry = join(root, ...parts);
  ordinaryPath(entry);
  accessSync(entry, constants.R_OK);
  return { root, entry };
}

export function checkAssemblyScriptProjectWorkspace(project, assemblyScript) {
  const { workspace } = assemblyScript;
  ordinaryPath(workspace, true);
  const fromSource = relative(project.root, workspace);
  if (!fromSource || (!isAbsolute(fromSource) && fromSource !== '..' && !fromSource.startsWith('..' + sep))) {
    throw new Error('Selected build workspace must be outside the AssemblyScript source project');
  }
}

export function buildAssemblyScriptProject(project, assemblyScript, spawn = spawnSync) {
  checkAssemblyScriptProjectWorkspace(project, assemblyScript);
  return compileAssemblyScript(project.entry, assemblyScript, { prefix: 'project-as-', outputName: 'main.wasm' }, spawn);
}
