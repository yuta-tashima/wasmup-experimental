import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { readPythonProject, buildPythonProject } from './python-project.mjs';
const root = mkdtempSync(join(tmpdir(), 'wasmup-pyproject-'));
const dir = join(root, 'project');
mkdirSync(dir);
writeFileSync(join(dir,'main.py'),'print(42)');
writeFileSync(join(root,'outside.py'),'print(0)');
const manifest = join(dir,'pyproject.toml');
const probe = spawnSync(process.platform === 'win32' ? 'py' : 'python3', [...(process.platform === 'win32' ? ['-3'] : []), '-c', 'import tomllib']);
const skip = probe.status !== 0;
function config(entry='main.py', deps='[]', name='demo.app') {
  writeFileSync(manifest, `[project]\nname="${name}"\ndependencies=${deps}\n[tool.wasmup]\nentry="${entry}"\n`);
}
test('Python project reads entry and portable artifact', {skip}, () => {
  config(); const p = readPythonProject(manifest);
  assert.equal(p.artifact,'demo-app'); assert.deepEqual(p.dependencies,[]); assert.equal(p.entry,join(dir,'main.py'));
});
test('Python project rejects external entry', {skip}, () => {config('../outside.py'); assert.throws(()=>readPythonProject(manifest), /inside the project/);});
test('Python project rejects malformed dependencies', {skip}, () => {config('main.py','[42]'); assert.throws(()=>readPythonProject(manifest), /Invalid project dependencies/);});
test('Python project rejects reserved artifact', {skip}, () => {config('main.py','[]','con'); assert.throws(()=>readPythonProject(manifest), /portable artifact/);});
test('Python project rejects invalid venv', {skip}, () => {config('main.py','["packaging"]'); assert.throws(()=>buildPythonProject(manifest,dir,{venv:join(root,'missing')}), /Invalid project venv/);});