import { lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { sandboxToolchain, withRust, withTinyGo } from './sandbox-toolchain.mjs';

const quote = value => "'" + value.replaceAll("'", "''") + "'";

export function userSelection(file) {
  if (!['win32', 'linux', 'darwin'].includes(process.platform)) throw new Error('Unsupported selection host');
  const config = JSON.parse(readFileSync(file, 'utf8'));
  if (config.version !== 1 || typeof config.toolchainRoot !== 'string' || !isAbsolute(config.toolchainRoot)) {
    throw new Error('Invalid user selection');
  }
  let selected = sandboxToolchain(config.toolchainRoot);
  const expected = process.platform === 'win32' ? (process.arch==='arm64'?'windows-arm64':undefined) : process.platform === 'linux' ? 'linux-'+process.arch : 'macos-'+process.arch;
  if (selected.platform !== expected) throw new Error('Selection does not match this host');
  if (config.rustRoot !== undefined) {
    if (typeof config.rustRoot !== 'string' || !isAbsolute(config.rustRoot)) throw new Error('Invalid Rust selection');
    selected = withRust(selected, config.rustRoot);
  }
  if (config.tinygoRoot !== undefined) {
    if (typeof config.tinygoRoot !== 'string' || !isAbsolute(config.tinygoRoot)) throw new Error('Invalid TinyGo selection');
    selected = withTinyGo(selected, config.tinygoRoot);
  }
  return selected;
}

export function setupUser(args, cli) {
  if (!['win32', 'linux', 'darwin'].includes(process.platform)) throw new Error('Unsupported setup host');
  const windows = process.platform === 'win32';
  if (!windows && process.getuid() === 0) throw new Error('Run as a standard user, not root');
  const usage = 'Usage: setup-user <successful-run> [--rust-root <rust-run>] [--tinygo-root <tinygo-run>] [--user-directory <fresh-directory>]';
  if (![1, 3, 5, 7].includes(args.length) || !args[0] || args[0].startsWith('--')) throw new Error(usage);
  const options = new Map();
  for (let i = 1; i < args.length; i += 2) {
    if (!['--rust-root', '--tinygo-root', '--user-directory'].includes(args[i]) || options.has(args[i]) || !args[i+1] || args[i+1].startsWith('--')) throw new Error(usage);
    options.set(args[i], args[i+1]);
  }
  let selected = sandboxToolchain(args[0]);
  const expected = windows ? (process.arch==='arm64'?'windows-arm64':undefined) : process.platform === 'linux' ? 'linux-'+process.arch : 'macos-'+process.arch;
  if (selected.platform !== expected) throw new Error('Selection does not match this host');
  if (options.has('--rust-root')) selected = withRust(selected, options.get('--rust-root'));
  if (options.has('--tinygo-root')) selected = withTinyGo(selected, options.get('--tinygo-root'));
  const destination = options.get('--user-directory') ?? (windows && process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'WASMUP'));
  if (!destination || !isAbsolute(destination)) throw new Error('User directory must be an absolute path' + (windows ? ' (or set LOCALAPPDATA)' : ' (--user-directory required)'));
  const directory = resolve(destination);
  // Require an existing ordinary parent chain and an entirely new destination.
  for (let path = dirname(directory); ; path = dirname(path)) {
    const stat = lstatSync(path);
    if (!stat.isDirectory() || stat.isSymbolicLink() || (!windows && (stat.mode & 0o022))) throw new Error('Unsafe user directory ancestor rejected: ' + path);
    if (dirname(path) === path) break;
  }
  const config = join(directory, 'selection.json');
  const activate = join(directory, windows ? 'activate.ps1' : 'activate.sh');
  const shellQuote = value => "'" + value.replaceAll("'", "'\"'\"'") + "'";
  const script = windows ? `# Dot-source in each PowerShell session. No PATH/profile changes.\r\n` +
    `if (Get-Command wasmup -ErrorAction SilentlyContinue) { throw 'A wasmup command already exists; no command replaced.' }\r\n` +
    `function global:wasmup {\r\n  & ${quote(process.execPath)} ${quote(cli)} --selection-file ${quote(config)} @args\r\n}\r\n` :
    `# Source in each shell session. No PATH/profile changes.\n` +
    `if command -v wasmup >/dev/null 2>&1; then\n  echo 'A wasmup command already exists; no command replaced.' >&2\n  return 1\nfi\n` +
    `wasmup() {\n  ${shellQuote(process.execPath)} ${shellQuote(cli)} --selection-file ${shellQuote(config)} "$@"\n}\n`;
  mkdirSync(directory, { mode: 0o700 }); // EEXIST, including dangling links: never reuse/overwrite.
  writeFileSync(config, JSON.stringify({ version: 1, toolchainRoot: selected.root, ...(selected.rust ? { rustRoot: selected.rust.root } : {}), ...(selected.tinygo ? { tinygoRoot: selected.tinygo.root } : {}) }, null, 2) + '\n', { flag: 'wx' });
  // BOM keeps non-ASCII paths readable by Windows PowerShell 5.1.
  writeFileSync(activate, (windows ? '\uFEFF' : '') + script, { flag: 'wx' });
  console.log('Selected: ' + selected.root);
  console.log('Activate in each shell session:\n. ' + (windows ? quote(activate) : shellQuote(activate)));
  return 0;
}
