#!/usr/bin/env node
// One explicit opt-in for the existing verified installers, never a global install.
import { spawnSync } from 'node:child_process';
import { lstatSync, readdirSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setupUser } from './windows-user.mjs';
import { easySetup, isEasySetup } from './easy-setup.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const sandbox = join(root, '.sandbox');
const hosts = {
  'win32/arm64': ['powershell.exe', ['-NoProfile','-File'], 'install.ps1', 'install-rust.ps1', 'c-hello-', '-Plan', '-Install'],
  'win32/x64': ['powershell.exe', ['-NoProfile','-File'], 'install.ps1', 'install-rust.ps1', 'c-hello-', '-Plan', '-Install'],
  'linux/arm64': ['python3', ['-B'], 'install-linux.py', 'install-rust-posix.py', 'linux-c-hello-', '--plan', '--install'],
  'linux/x64': ['python3', ['-B'], 'install-linux.py', 'install-rust-posix.py', 'linux-c-hello-', '--plan', '--install'],
  'darwin/x64': ['python3', ['-B'], 'install-macos.py', 'install-rust-posix.py', 'macos-c-hello-', '--plan', '--install'],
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
  if (isEasySetup(args)) return easySetup(args, root, { installerName: cInstaller, runPrefix: cPrefix, plan, install });
  const coreOnly=process.platform==='win32' && process.arch==='arm64';
  if (coreOnly && args[0]==='--install') {
    console.log('Windows ARM64: native TinyGo unavailable; use --install-core for C/C++/Rust.');
    throw new Error('Four-language installation is not supported on Windows ARM64');
  }
  if (coreOnly && args[0]==='--select' && args.length===4) throw new Error('Native TinyGo is unavailable on Windows ARM64');
  const python=process.platform==='win32'?'py':'python3';
  const pythonArgs=process.platform==='win32'?['-3','-B']:['-B'];
  if (args.length === 0 || (args.length===1 && ['--plan','--plan-core'].includes(args[0]))) {
    invoke(command,[...base,join(root,cInstaller),plan]);
    invoke(command,[...base,join(root,rustInstaller),plan]);
    if (!coreOnly && args[0]!=='--plan-core') invoke(process.execPath,[join(root,'tinygo-plan.mjs'),'--plan']);
    console.log(coreOnly?'PLAN ONLY: no changes. Windows ARM64: use --install-core for C/C++/Rust; native TinyGo unavailable.':'PLAN ONLY: no changes. Use --install for C/C++/Rust/TinyGo, or --install-core for C/C++/Rust.');
    return;
  }
  if (process.platform !== 'win32' && process.getuid() === 0) throw new Error('Run as a standard user, not root');
  let c,rust,go;
  if (args.length===1 && ['--install','--install-core'].includes(args[0])) {
    // Check TinyGo's local prerequisites before starting downloads.
    if (args[0]==='--install') invoke(python,[...pythonArgs,join(root,'install-tinygo.py'),process.platform==='win32'?'--preflight':'--plan']);
    const beforeC=runs(cPrefix);
    invoke(command,[...base,join(root,cInstaller),install]);
    c=fresh(beforeC,cPrefix);
    const beforeRust=runs('rust-setup-');
    invoke(command,[...base,join(root,rustInstaller),install]);
    rust=fresh(beforeRust,'rust-setup-');
    if (args[0]==='--install') {
      const beforeGo=runs('tinygo-setup-');
      invoke(python,[...pythonArgs,join(root,'install-tinygo.py'),'--install']);
      go=fresh(beforeGo,'tinygo-setup-');
    }
  } else if ([3,4].includes(args.length) && args[0]==='--select') {
    c=resolve(args[1]); rust=resolve(args[2]);
    if (args.length===4) go=resolve(args[3]);
  } else throw new Error('Usage: node setup.mjs [--plan | --plan-core | --install | --install-core | --select <c-run> <rust-run> [tinygo-run]]\nFor Easy Setup: node setup.mjs --check. See EASY-SETUP.md for installation and CLI commands.');
  // No selection is written until the combined native smoke actually passes.
  const destination=join(sandbox,'setup-'+randomUUID());
  if (go) {
    invoke(process.execPath,[join(root,'scripts','ci-tinygo-smoke.mjs'),c,rust,go,destination]);
  } else {
    invoke(process.execPath,[join(root,'scripts','ci-rust-smoke.mjs'),c,rust]);
    setupUser([c,'--rust-root',rust,'--user-directory',destination],join(root,'cli.mjs'));
  }
  console.log('SETUP PASS: '+destination);
  console.log('After activation: wasmup run '+(go?'hello_go.go':'hello.rs'));
}
try { process.exitCode = main(process.argv.slice(2)) ?? 0; }
catch(e) { console.error('Setup failed: '+e.message); process.exitCode=1; }
