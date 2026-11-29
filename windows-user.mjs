import { lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { sandboxToolchain } from './sandbox-toolchain.mjs';

const quote = value => "'" + value.replaceAll("'", "''") + "'";

export function userSelection(file) {
  if (process.platform !== 'win32') throw new Error('User selection requires Windows');
  const config = JSON.parse(readFileSync(file, 'utf8'));
  if (config.version !== 1 || typeof config.toolchainRoot !== 'string' || !isAbsolute(config.toolchainRoot)) {
    throw new Error('Invalid user selection');
  }
  const selected = sandboxToolchain(config.toolchainRoot);
  if (selected.platform) throw new Error('Select a Windows install');
  return selected;
}

export function setupUser(args, cli) {
  if (process.platform !== 'win32') throw new Error('User setup requires Windows');
  if (![1, 3].includes(args.length) || (args.length === 3 && args[1] !== '--user-directory')) {
    throw new Error('Usage: setup-user <successful-run> [--user-directory <fresh-directory>]');
  }
  const selected = sandboxToolchain(args[0]);
  if (selected.platform) throw new Error('Select a Windows install');
  const destination = args.length === 3 ? args[2] : process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'WASMUP');
  if (!destination || !isAbsolute(destination)) throw new Error('User directory must be an absolute path (or set LOCALAPPDATA)');
  const directory = resolve(destination);
  // Require an existing ordinary parent chain and an entirely new destination.
  for (let path = dirname(directory); ; path = dirname(path)) {
    const stat = lstatSync(path);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Redirected user directory ancestor rejected: ' + path);
    if (dirname(path) === path) break;
  }
  const config = join(directory, 'selection.json');
  const activate = join(directory, 'activate.ps1');
  const script = `# Dot-source in each PowerShell session. No PATH/profile changes.\r\n` +
    `if (Get-Command wasmup -ErrorAction SilentlyContinue) { throw 'A wasmup command already exists; no command replaced.' }\r\n` +
    `function global:wasmup {\r\n  & ${quote(process.execPath)} ${quote(cli)} --selection-file ${quote(config)} @args\r\n}\r\n`;
  mkdirSync(directory); // EEXIST, including dangling links: never reuse/overwrite.
  writeFileSync(config, JSON.stringify({ version: 1, toolchainRoot: selected.root }, null, 2) + '\n', { flag: 'wx' });
  // BOM keeps non-ASCII paths readable by Windows PowerShell 5.1.
  writeFileSync(activate, '\uFEFF' + script, { flag: 'wx' });
  console.log('Selected: ' + selected.root);
  console.log('Activate in each PowerShell session:\n. ' + quote(activate));
  return 0;
}
