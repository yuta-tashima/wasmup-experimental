import { spawnSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { resolve, extname, isAbsolute, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = dirname(fileURLToPath(import.meta.url));
export function buildCobol(source, output, modules = []) {
  const win=process.platform==='win32'; if (!(win&&process.arch==='x64'||['linux','darwin'].includes(process.platform)&&['x64','arm64'].includes(process.arch))) throw Error('Unsupported COBOL host');
  const bash = process.env.WASMUP_COBOL_BASH;
  if (!bash || !isAbsolute(bash) || !existsSync(bash)) throw Error('Set WASMUP_COBOL_BASH to the prepared MSYS2 bash.exe');
  const inputs = [source, ...modules].map(file => resolve(file)), target = resolve(output);
  if (inputs.some(input => !['.cob','.cbl'].includes(extname(input).toLowerCase()) || !existsSync(input) || !statSync(input).isFile())) throw Error('Invalid COBOL source');
  if (existsSync(target)) throw Error('Output already exists');
  const script = resolve(root,'research/cobol/build-linked.sh');
  const r = spawnSync(bash, win?['-lc','exec bash "$0" "$@"',script,target,...inputs]:[script,target,...inputs], {cwd:root, shell:false, stdio:'inherit', env:{...process.env,...(win?{MSYSTEM:'UCRT64',CHERE_INVOKING:'1',PATH:dirname(bash)+';'+process.env.PATH}:{}),LANG:'C',WASMUP_NODE:process.execPath}});
  if (r.error || r.status !== 0) throw Error('COBOL build failed: '+(r.error?.message ?? r.status));
  if (!existsSync(target) || !statSync(target).size) throw Error('Missing Wasm output');
  return target;
}
