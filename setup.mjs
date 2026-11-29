#!/usr/bin/env node
// One explicit opt-in for the existing verified installers, never a global install.
import { spawnSync } from 'node:child_process';
import { lstatSync, readdirSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setupUser } from './windows-user.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const sandbox = join(root, '.sandbox');
const hosts = {
  'win32/x64': ['powershell.exe', ['-NoProfile','-File'], 'install.ps1', 'install-rust.ps1', 'c-hello-', '-Plan', '-Install'],
  'linux/x64': ['python3', ['-B'], 'install-linux.py', 'install-rust-posix.py', 'linux-c-hello-', '--plan', '--install'],
  'darwin/arm64': ['python3', ['-B'], 'install-macos.py', 'install-rust-posix.py', 'macos-c-hello-', '--plan', '--install'],
};
function invoke(executable, args) {
  const r = spawnSync(executable, args, {cwd:root, stdio:'inherit', shell:false});
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(executable + ' exited with ' + (r.status ?? r.signal));
}
function runs(prefix) {
  let stat;
  try { stat = lstatSync(sandbox); } catch (e) { if (e.code === 'ENOENT') return []; throw e; }
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Unsafe .sandbox directory');
  return readdirSync(sandbox, {withFileTypes:true}).filter(e=>e.isDirectory() && e.name.startsWith(prefix)).map(e=>e.name);
}
function fresh(before,prefix) {
  const after = runs(prefix).filter(name=>!before.includes(name));
  if (after.length !== 1) throw new Error('Expected exactly one new '+prefix+' run; inspect retained installations');
  return join(sandbox,after[0]);
}
function main(args) {
  const host=hosts[process.platform+'/'+process.arch];
  if (!host) throw new Error('Unsupported setup host');
  const [command,base,cInstaller,rustInstaller,cPrefix,plan,install]=host;
  if (args.length === 0 || (args.length===1 && args[0]==='--plan')) {
    invoke(command,[...base,join(root,cInstaller),plan]);
    invoke(command,[...base,join(root,rustInstaller),plan]);
    console.log('PLAN ONLY: no changes. To install C/C++/Rust and Wasmtime: node setup.mjs --install');
    return;
  }
  if (process.platform !== 'win32' && process.getuid() === 0) throw new Error('Run as a standard user, not root');
  let c,rust;
  if (args.length===1 && args[0]==='--install') {
    const beforeC=runs(cPrefix);
    invoke(command,[...base,join(root,cInstaller),install]);
    c=fresh(beforeC,cPrefix);
    const beforeRust=runs('rust-setup-');
    invoke(command,[...base,join(root,rustInstaller),install]);
    rust=fresh(beforeRust,'rust-setup-');
  } else if (args.length===3 && args[0]==='--select') {
    c=resolve(args[1]); rust=resolve(args[2]);
  } else throw new Error('Usage: node setup.mjs [--plan | --install | --select <c-run> <rust-run>]');
  // No selection is written until the combined native smoke actually passes.
  invoke(process.execPath,[join(root,'scripts','ci-rust-smoke.mjs'),c,rust]);
  const destination=join(sandbox,'setup-'+randomUUID());
  setupUser([c,'--rust-root',rust,'--user-directory',destination],join(root,'cli.mjs'));
  console.log('SETUP PASS: '+destination);
  console.log('After activation: wasmup run hello.rs');
}
try { main(process.argv.slice(2)); }
catch(e) { console.error('Setup failed: '+e.message); process.exitCode=1; }
