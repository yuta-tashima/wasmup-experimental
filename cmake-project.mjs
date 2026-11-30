import { spawnSync } from 'node:child_process';
import { accessSync, constants, copyFileSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, extname, isAbsolute, join, parse, relative, sep } from 'node:path';
import { isPortableArtifactName, projectBuildResult, projectToolEnv, projectWorkspace } from './project-build.mjs';

export function readCmakeProject(input, target) {
  if (!isPortableArtifactName(target)) throw new Error('CMake target must be a portable artifact name');
  const name = 'CMakeLists.txt';
  if (basename(input) !== name || !input.endsWith(name)) throw new Error('Expected a file named ' + name);
  const root = realpathSync.native(dirname(input));
  if (!readdirSync(root).includes(name) || !lstatSync(join(root, name)).isFile()) {
    throw new Error(name + ' must be an existing regular file');
  }
  return { root, target };
}

export function readCmakeTools(env = process.env) {
  const windows = process.platform === 'win32';
  const executable = key => {
    const path = env[key];
    const message = key + ' must specify an absolute path to an executable file' + (windows ? ' (.exe)' : '');
    if (!path || !isAbsolute(path) || (windows && (parse(path).root.length <= 1 || extname(path).toLowerCase() !== '.exe'))) {
      throw new Error(message);
    }
    if (!statSync(path, { throwIfNoEntry: false })?.isFile()) throw new Error(message);
    try { accessSync(path, constants.X_OK); }
    catch { throw new Error(message); }
    return path;
  };
  return { cmake: executable('WASMUP_CMAKE'), ninja: executable('WASMUP_NINJA') };
}

export function buildCmakeProject(project, selected, { cmake, ninja }, spawn = spawnSync) {
  const toolchain = join(selected.sdkRoot, 'share', 'cmake', 'wasi-sdk-p1.cmake');
  if (!lstatSync(toolchain, { throwIfNoEntry: false })?.isFile()) {
    throw new Error('Missing selected WASI SDK toolchain file: ' + toolchain);
  }
  const workspace = realpathSync.native(projectWorkspace(selected));
  const fromSource = relative(project.root, workspace);
  if (!fromSource || (fromSource !== '..' && !fromSource.startsWith('..' + sep) && !isAbsolute(fromSource))) {
    throw new Error('Selected build workspace must be outside the CMake source project');
  }
  const buildDir = mkdtempSync(join(workspace, 'cmake-'));
  const outputDir = join(buildDir, 'bin');
  mkdirSync(outputDir);
  const out = join(outputDir, project.target + '.wasm');
  const env = { ...projectToolEnv('PATH', 'COMSPEC'), TMPDIR: buildDir, TMP: buildDir, TEMP: buildDir };
  const options = { cwd: buildDir, stdio: 'inherit', shell: false, env };
  const configure = spawn(cmake, [
    '-S', project.root, '-B', buildDir, '-G', 'Ninja',
    '-DCMAKE_MAKE_PROGRAM:FILEPATH=' + ninja,
    '-DWASI_SDK_PREFIX:PATH=' + selected.sdkRoot,
    '-DCMAKE_TOOLCHAIN_FILE:FILEPATH=' + toolchain,
    '-DCMAKE_RUNTIME_OUTPUT_DIRECTORY:PATH=' + outputDir,
  ], options);
  if (configure.error) throw configure.error;
  if (configure.signal) throw new Error('CMake configure terminated by ' + configure.signal);
  if (configure.status !== 0) return configure.status ?? 1;

  const result = spawn(cmake, ['--build', buildDir, '--target', project.target], options);
  if (result.status === 0) {
    const info = lstatSync(outputDir, { throwIfNoEntry: false });
    if (!info?.isDirectory() || relative(outputDir, realpathSync.native(outputDir))) {
      throw new Error('CMake runtime output directory is missing or redirected: ' + outputDir);
    }
    // CMake platform modules may reset the SDK's executable suffix.
    const unsuffixed = join(outputDir, project.target);
    const named = lstatSync(out, { throwIfNoEntry: false });
    const plain = lstatSync(unsuffixed, { throwIfNoEntry: false });
    if (named && plain) throw new Error('Ambiguous CMake target output: ' + project.target);
    if (!named && plain) {
      projectBuildResult(result, unsuffixed, 'CMake build');
      copyFileSync(unsuffixed, out, constants.COPYFILE_EXCL);
    }
  }
  return projectBuildResult(result, out, 'CMake build');
}
