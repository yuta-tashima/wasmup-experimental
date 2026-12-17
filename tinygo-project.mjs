import { spawnSync } from 'node:child_process';
import { lstatSync, mkdtempSync, readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { projectBuildResult, projectToolEnv, projectWorkspace } from './project-build.mjs';
import { selectedTinyGoEnv } from './sandbox-toolchain.mjs';

const modulePath = /^[a-zA-Z0-9][a-zA-Z0-9_.-]*(?:\/[a-zA-Z0-9][a-zA-Z0-9_.-]*)*$/;
const goVersion = /^1\.(?:0|[1-9][0-9]*)(?:\.(?:0|[1-9][0-9]*))?$/;

export function readTinyGoProject(input) {
  const file = resolve(input);
  if (basename(file) !== 'go.mod') throw new Error('Expected a file named go.mod');
  const root = realpathSync.native(dirname(file));
  const manifest = join(root, 'go.mod');
  if (!lstatSync(manifest, { throwIfNoEntry: false })?.isFile()) {
    throw new Error('go.mod must be an existing regular file');
  }
  for (const name of ['go.sum', 'vendor', 'go.work', 'go.work.sum']) {
    if (lstatSync(join(root, name), { throwIfNoEntry: false })) {
      throw new Error('Unsupported Go project path: ' + name);
    }
  }

  const directives = new Set();
  for (const [index, line] of readFileSync(manifest, 'utf8').split(/\r?\n/).entries()) {
    const content = line.replace(/(?:^[ \t]*|[ \t]+)\/\/.*$/, '').replace(/^[ \t]+|[ \t]+$/g, '');
    if (!content) continue;
    const match = /^(module|go)[ \t]+([^ \t]+)$/.exec(content);
    if (!match || !(match[1] === 'module' ? modulePath : goVersion).test(match[2])) {
      throw new Error('Unsupported go.mod syntax at line ' + (index + 1) + '. Expected a module or go directive');
    }
    const [, directive] = match;
    if (directives.has(directive)) throw new Error('Duplicate go.mod directive: ' + directive);
    directives.add(directive);
  }
  if (!directives.has('module') || !directives.has('go')) throw new Error('go.mod requires module and go directives');
  return { root };
}

export function buildTinyGoProject(project, selected, spawn = spawnSync) {
  const tinygo = selected.tinygo;
  const workspace = projectWorkspace(selected);
  for (const directory of [workspace, realpathSync.native(tinygo.root)]) {
    const fromSource = relative(project.root, directory);
    if (!fromSource || (fromSource !== '..' && !fromSource.startsWith('..' + sep) && !isAbsolute(fromSource))) {
      throw new Error('Selected workspace and TinyGo install must be outside the Go source project');
    }
  }
  const buildDir = mkdtempSync(join(workspace, 'project-'));
  const out = join(buildDir, 'main.wasm');
  const env = {
    ...selectedTinyGoEnv(tinygo, projectToolEnv()),
    // TinyGo invokes the selected Go tool to load the module and its imports.
    GO111MODULE: 'on', GOFLAGS: '-mod=readonly', GOVCS: '*:off',
    TMPDIR: buildDir, TMP: buildDir, TEMP: buildDir,
  };
  const result = spawn(tinygo.compiler, ['build', '-target=wasi', '-no-debug', '-trimpath', '-buildvcs=false', '-o', out, '.'], {
    cwd: project.root, stdio: 'inherit', shell: false, env,
  });
  return projectBuildResult(result, out, 'TinyGo');
}
