import { spawnSync } from 'node:child_process';
import { accessSync, constants, lstatSync, mkdirSync, readdirSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { projectBuildResult, projectWorkspace } from './project-build.mjs';
import { zigBuildWorkspace } from './zig-single-file.mjs';

export function readZigProject(input) {
  if (basename(input) !== 'build.zig' || /[\\/]$/.test(input)) {
    throw new Error('Expected a file named build.zig');
  }
  const root = realpathSync.native(dirname(resolve(input)));
  const manifest = join(root, 'build.zig');
  if (!readdirSync(root).includes('build.zig') || !lstatSync(manifest).isFile()) {
    throw new Error('build.zig must be an existing regular file');
  }
  accessSync(manifest, constants.R_OK);
  if (lstatSync(join(root, 'build.zig.zon'), { throwIfNoEntry: false })) {
    throw new Error('Zig projects with build.zig.zon are unsupported');
  }
  return { root };
}

export function buildZigProject(project, selected, spawn = spawnSync) {
  const workspace = realpathSync.native(projectWorkspace(selected));
  const fromSource = relative(project.root, workspace);
  if (!fromSource || (fromSource !== '..' && !fromSource.startsWith('..' + sep) && !isAbsolute(fromSource))) {
    throw new Error('Selected build workspace must be outside the Zig source project');
  }
  const { directory, env } = zigBuildWorkspace(workspace, 'project-zig-');
  const prefix = join(directory, 'install');
  const packages = join(directory, 'packages');
  mkdirSync(packages, { mode: 0o700 });
  const bin = join(prefix, 'bin');
  const out = join(bin, 'wasmup.wasm');
  // Zig 0.17.1 build accepts --cache-dir, but its build runner rejects
  // --global-cache-dir. ZIG_GLOBAL_CACHE_DIR already isolates that cache.
  const result = spawn(selected.zig.compiler, [
    'build', 'install', '-Dtarget=' + selected.zig.target, '--prefix', prefix,
    '--cache-dir', env.ZIG_LOCAL_CACHE_DIR,
    '--system', packages,
  ], { cwd: project.root, env, stdio: 'inherit', shell: false });
  if (result.status === 0 && !result.error && !result.signal) {
    for (const path of [directory, prefix, bin]) {
      if (!lstatSync(path, { throwIfNoEntry: false })?.isDirectory() || relative(path, realpathSync.native(path))) {
        throw new Error('Zig project output directory is missing or redirected: ' + path);
      }
    }
  }
  return { moduleFile: projectBuildResult(result, out, 'Zig project build'), env };
}
