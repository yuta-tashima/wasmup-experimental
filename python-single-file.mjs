import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, statSync, existsSync, renameSync } from 'node:fs';
import { join, resolve, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

export function discoverImports(source, python = process.env.WASMUP_PYTHON_HOST) {
  const command = python || (process.platform === 'win32' ? 'py' : 'python3');
  const args = !python && process.platform === 'win32' ? ['-3'] : [];
  const result = spawnSync(command, [...args, '-I', fileURLToPath(new URL('./python-discover-imports.py', import.meta.url)), source], { encoding: 'utf8', shell: false });
  if (result.error || result.status !== 0) throw new Error('Python import analysis failed: ' + (result.error?.message || result.stderr));
  const modules = JSON.parse(result.stdout);
  if (!Array.isArray(modules) || !modules.every(name => typeof name === 'string' && /^[\p{ID_Start}_][\p{ID_Continue}]*(?:\.[\p{ID_Start}_][\p{ID_Continue}]*)*$/u.test(name))) throw new Error('Invalid Python import analysis result');
  return modules;
}

export function generateWrapper(source, workspace, modules = []) {
  const bytes = readFileSync(source);
  mkdirSync(workspace, { recursive: true });
  writeFileSync(join(workspace, 'wasmup_user_script.py'), bytes, { flag: 'wx' });
  const prelude = modules.map(name => 'import ' + name).join('\n');
  const literal = JSON.stringify(bytes.toString('base64'));
  writeFileSync(join(workspace, 'wasmup_entry.py'), `${prelude}\nimport base64\nfrom wit.exports.wasi.cli_v0_2 import run, Run\n\n@run.guest\nclass Cli(Run):\n    def run(self):\n        source = base64.b64decode(${literal})\n        namespace = {"__name__": "__main__", "__file__": "main.py", "__package__": None}\n        exec(compile(source, "main.py", "exec"), namespace)\n`, { flag: 'wx' });
}
export function buildPython(source, output, options = {}) {
  if (!source || !output) throw new Error('Usage: build-python.mjs source.py output.wasm');
  const input = resolve(source), target = resolve(output);
  if (extname(input).toLowerCase() !== '.py' || !existsSync(input) || !statSync(input).isFile()) throw new Error('Python source file not found or invalid');
  if (extname(target) !== '.wasm' || existsSync(target)) throw new Error('Output must be a new .wasm file');
  const compiler = options.compiler;
  const wit = options.wit;
  if (!compiler || !existsSync(compiler)) throw new Error('componentize-py executable not found');
  if (!wit || !existsSync(wit)) throw new Error('WIT definitions not found');
  const workspace = mkdtempSync(join(dirname(target), '.wasmup-python-'));
  generateWrapper(input, workspace, discoverImports(input, options.python));
  const temporary = join(workspace, 'result.wasm');
  const result = spawnSync(compiler, ['-d', wit, '-w', 'wasi:cli/command@0.2.0', 'componentize', '-p', workspace, '-p', dirname(input), 'wasmup_entry', '-o', temporary], { cwd: workspace, stdio: 'inherit', shell: false, env: options.env });
  if (result.error) throw new Error(`componentize-py launch failed: ${result.error.message}`);
  if (result.status !== 0) throw new Error(`componentize-py failed: ${result.status ?? result.signal}`);
  if (!existsSync(temporary) || statSync(temporary).size === 0) throw new Error('Compiler produced no Wasm');
  renameSync(temporary, target);
  console.log(`Built ${target}: ${statSync(target).size} bytes`);
  return target;
}
