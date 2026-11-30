import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildCmakeProject, readCmakeProject, readCmakeTools } from './cmake-project.mjs';
import { main } from './cli.mjs';

const base = fileURLToPath(new URL('./.sandbox/workspace/', import.meta.url));
const suffix = process.platform === 'win32' ? '.exe' : '';
const validModule = Buffer.from('0061736d01000000', 'hex');

function fixture() {
  mkdirSync(base, { recursive: true });
  const root = realpathSync.native(mkdtempSync(join(base, 'cmake-unit-')));
  const source = join(root, "source ' [literal] & spaces");
  const file = join(source, 'CMakeLists.txt');
  const workspace = join(root, 'workspace');
  const sdkRoot = join(root, 'official SDK');
  const toolchain = join(sdkRoot, 'share', 'cmake', 'wasi-sdk-p1.cmake');
  const tools = { cmake: join(root, 'explicit cmake' + suffix), ninja: join(root, 'explicit ninja' + suffix) };
  for (const directory of [source, workspace, dirname(toolchain)]) mkdirSync(directory, { recursive: true });
  for (const path of [file, toolchain]) writeFileSync(path, '');
  for (const path of Object.values(tools)) writeFileSync(path, '', { mode: 0o755 });
  const target = 'my_WASI-app2';
  return { file, workspace, toolchain, selected: { root, sdkRoot }, tools, project: { root: source, target } };
}

test('accepts only an exact regular CMakeLists.txt and a portable target name', () => {
  const { file, project } = fixture();
  assert.deepEqual(readCmakeProject(relative(process.cwd(), file), project.target), project);
  for (const target of ['', '-target', 'two targets', '../app', 'a;b', 'app.wasm', 'app\n', 'COM1']) {
    assert.throws(() => readCmakeProject(file, target), /portable artifact name/);
  }
  assert.throws(() => readCmakeProject(join(project.root, 'cmakelists.txt'), project.target), /named CMakeLists.txt/);
  assert.throws(() => readCmakeProject(file + '/', project.target), /named CMakeLists.txt/);
  const other = join(project.root, 'other.txt');
  const wrongCase = join(project.root, 'cmakelists.txt');
  renameSync(file, other);
  renameSync(other, wrongCase);
  assert.throws(() => readCmakeProject(file, project.target), /regular file/);
  renameSync(wrongCase, other);
  mkdirSync(file);
  assert.throws(() => readCmakeProject(file, project.target), /regular file/);
});

test('requires explicit absolute executable paths for both tools', () => {
  const { tools, workspace } = fixture();
  const env = { WASMUP_CMAKE: tools.cmake, WASMUP_NINJA: tools.ninja };
  assert.deepEqual(readCmakeTools(env), tools);
  for (const key of Object.keys(env)) {
    for (const path of [undefined, '.', 'cmake' + suffix, workspace, join(workspace, 'missing' + suffix)]) {
      assert.throws(() => readCmakeTools({ ...env, [key]: path, PATH: dirname(tools.cmake) }), new RegExp(key));
    }
  }
  if (process.platform === 'win32') {
    assert.throws(() => readCmakeTools({ ...env, WASMUP_CMAKE: '\\cmake.exe' }), /WASMUP_CMAKE/);
  } else {
    chmodSync(tools.ninja, 0o644);
    assert.throws(() => readCmakeTools(env), /WASMUP_NINJA/);
  }
});

test('CMake commands require a selection and exactly two positional inputs', () => {
  for (const action of ['build-cmake', 'run-cmake']) {
    assert.equal(main([action, 'CMakeLists.txt', 'hello']), 2);
    assert.equal(main([action, 'CMakeLists.txt']), 2);
    assert.equal(main([action, 'CMakeLists.txt', 'hello', '-DOTHER=1']), 2);
  }
});

test('configures a fresh directory and builds only the named target with the selected SDK', () => {
  const { workspace, toolchain, selected, project, tools } = fixture();
  const artifacts = new Set();
  for (let attempt = 0; attempt < 2; attempt++) {
    const calls = [];
    const artifact = buildCmakeProject(project, selected, tools, (command, args, options) => {
      calls.push({ command, args, options });
      if (args[0] === '--build') writeFileSync(join(options.cwd, 'bin', project.target + '.wasm'), validModule);
      return { status: 0 };
    });
    assert.equal(calls.length, 2);
    const [{ options }] = calls;
    const directory = options.cwd;
    const outputDir = join(directory, 'bin');
    assert.match(relative(workspace, directory), /^cmake-[^\\/]+$/);
    assert.equal(options.shell, false);
    assert.equal(options.env.TMPDIR, directory);
    assert.deepEqual(calls, [
      { command: tools.cmake, options, args: [
        '-S', project.root, '-B', directory, '-G', 'Ninja',
        '-DCMAKE_MAKE_PROGRAM:FILEPATH=' + tools.ninja,
        '-DWASI_SDK_PREFIX:PATH=' + selected.sdkRoot,
        '-DCMAKE_TOOLCHAIN_FILE:FILEPATH=' + toolchain,
        '-DCMAKE_RUNTIME_OUTPUT_DIRECTORY:PATH=' + outputDir,
      ] },
      { command: tools.cmake, options, args: ['--build', directory, '--target', project.target] },
    ]);
    assert.equal(artifact, join(outputDir, project.target + '.wasm'));
    assert.ok(!artifacts.has(artifact));
    artifacts.add(artifact);
  }
});

test('rejects in-source workspaces and missing SDK toolchain files before invoking CMake', () => {
  const { selected, project, tools, workspace, toolchain } = fixture();
  const noSpawn = () => assert.fail('unexpected CMake invocation');
  for (const root of [workspace, selected.root]) {
    assert.throws(() => buildCmakeProject({ ...project, root }, selected, tools, noSpawn), /outside the CMake source/);
  }
  renameSync(toolchain, toolchain + '.old');
  assert.throws(() => buildCmakeProject(project, selected, tools, noSpawn), /Missing selected WASI SDK toolchain file/);
});

test('stops on configure failure and verifies build status and expected WebAssembly', () => {
  const { selected, project, tools } = fixture();
  const configureOnly = result => buildCmakeProject(project, selected, tools, (_cmd, args) => {
    assert.equal(args[0], '-S');
    return result;
  });
  assert.equal(configureOnly({ status: 6 }), 6);
  assert.throws(() => configureOnly({ error: new Error('spawn failed') }), /spawn failed/);
  assert.throws(() => configureOnly({ signal: 'SIGTERM' }), /CMake configure terminated by SIGTERM/);
  assert.equal(buildCmakeProject(project, selected, tools, (_cmd, args) => ({
    status: args[0] === '--build' ? 7 : 0,
  })), 7);
  for (const bytes of [undefined, 'invalid wasm']) {
    assert.throws(() => buildCmakeProject(project, selected, tools, (_cmd, args, { cwd }) => {
      if (args[0] === '--build' && bytes) writeFileSync(join(cwd, 'bin', project.target + '.wasm'), bytes);
      return { status: 0 };
    }), /did not produce a valid WebAssembly module/);
  }
  assert.throws(() => buildCmakeProject(project, selected, tools, (_cmd, args, { cwd }) => {
    if (args[0] === '--build') {
      const redirected = join(cwd, 'redirected');
      renameSync(join(cwd, 'bin'), redirected);
      writeFileSync(join(redirected, project.target + '.wasm'), validModule);
      symlinkSync(redirected, join(cwd, 'bin'), process.platform === 'win32' ? 'junction' : 'dir');
    }
    return { status: 0 };
  }), /runtime output directory is missing or redirected/);
});

test('normalizes a validated suffixless CMake output without overwriting the original', () => {
  const { selected, project, tools } = fixture();
  const artifact = buildCmakeProject(project, selected, tools, (_cmd, args, { cwd }) => {
    if (args[0] === '--build') writeFileSync(join(cwd, 'bin', project.target), validModule);
    return { status: 0 };
  });
  assert.equal(artifact.endsWith('.wasm'), true);
  assert.deepEqual(readFileSync(artifact), validModule);
  assert.deepEqual(readFileSync(artifact.slice(0, -5)), validModule);
});

test('rejects invalid suffixless output and ambiguous target files', () => {
  const { selected, project, tools } = fixture();
  for (const ambiguous of [false, true]) {
    assert.throws(() => buildCmakeProject(project, selected, tools, (_cmd, args, { cwd }) => {
      if (args[0] === '--build') {
        const raw = join(cwd, 'bin', project.target);
        writeFileSync(raw, ambiguous ? validModule : 'not WebAssembly');
        if (ambiguous) writeFileSync(raw + '.wasm', validModule);
      }
      return { status: 0 };
    }), ambiguous ? /Ambiguous CMake target output/ : /did not produce a valid WebAssembly module/);
  }
});
