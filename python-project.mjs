import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve, basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isPortableArtifactName } from './project-build.mjs';
import { buildPython } from './python-single-file.mjs';

export function readPythonProject(input, python = process.env.WASMUP_PYTHON_HOST) {
  const manifest = resolve(input);
  if (basename(manifest) !== 'pyproject.toml') throw new Error('Expected pyproject.toml');
  const command = python || (process.platform === 'win32' ? 'py' : 'python3');
  const args = !python && process.platform === 'win32' ? ['-3'] : [];
  const r = spawnSync(command, [...args, '-I', '-X', 'utf8', fileURLToPath(new URL('./python-read-project.py', import.meta.url)), manifest], {encoding:'utf8', shell:false, timeout:15000});
  if (r.error || r.status !== 0) throw new Error('Python project: ' + (r.error?.message || r.stderr.trim()));
  const project = JSON.parse(r.stdout);
  const artifact = project.name.replace(/\./g, '-');
  if (!isPortableArtifactName(artifact)) throw new Error('Invalid portable artifact name');
  return {...project, artifact};
}

export function buildPythonProject(input, workspace, options = {}) {
  const project = readPythonProject(input, options.python);
  if (project.dependencies.length) {
    const venv = options.venv || process.env.VIRTUAL_ENV;
    if (!venv) throw new Error('Activate a project venv with declared dependencies installed');
    const python = join(resolve(venv), process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
    if (!existsSync(python)) throw new Error('Invalid project venv');
    const check = spawnSync(python, ['-I', '-m', 'pip', 'check'], {encoding:'utf8', shell:false, timeout:30000});
    if (check.error || check.status !== 0) throw new Error('Project venv dependency check failed: ' + (check.error?.message || check.stdout + check.stderr));
    const verify = spawnSync(python, ['-I', '-X', 'utf8', fileURLToPath(new URL('./python-check-dependencies.py', import.meta.url)), ...project.dependencies], {encoding:'utf8', shell:false, timeout:30000});
    if (verify.error || verify.status !== 0) throw new Error('Project dependencies: ' + (verify.error?.message || verify.stderr.trim()));
    options = {...options, python, env: {...process.env, VIRTUAL_ENV: resolve(venv)}};
  }
  return buildPython(project.entry, join(resolve(workspace), project.artifact + '.wasm'), options);
}