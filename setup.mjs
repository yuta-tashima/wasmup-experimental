#!/usr/bin/env node
// One explicit opt-in for the existing verified installers, never a global install.
import { spawnSync } from 'node:child_process';
import { lstatSync, readdirSync, readFileSync, realpathSync, existsSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname, join, resolve, relative, isAbsolute } from 'node:path';
import { installPythonToolchain, detectNativeHost, installationPlan } from './scripts/install-python-toolchain.mjs';
import { fileURLToPath } from 'node:url';
import { setupUser } from './windows-user.mjs';
import { receiptPath } from './sandbox-toolchain.mjs';
import { chooseLanguages } from './language-menu.mjs';
import { languagePlan } from './language-selection.mjs';
import { cobolSetup } from './cobol-setup.mjs';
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
function pythonSetup(args) {
  if (args[0]==='--install-language' && args[1]==='python') {
    if(args.length!==2) throw Error('Usage: node setup.mjs --install-language python');
    if(process.platform!=='win32' && process.getuid()===0) throw Error('Run as a standard user');
    runs('python-');
    const receipt=installPythonToolchain(sandbox);
    console.log('Python installed: '+relative(root,receipt.compiler));
    console.log('Use node setup.mjs --with python "'+relative(root,join(dirname(dirname(dirname(receipt.wit))),'receipt.json'))+'" doctor (see receipt path below)');

    return 0;
  }
  if(args[0]==='--with' && args[1]==='python') {
    const [, , input, action,...rest]=args;
    if(!input || !['doctor','build','run','build-project','run-project'].includes(action)) throw Error('Usage: node setup.mjs --with python <receipt.json> doctor/build/run/build-project/run-project');
    const file=resolve(input);
    const base=realpathSync(dirname(file));
    const receipt=JSON.parse(readFileSync(file,'utf8'));
    const plan=installationPlan(detectNativeHost());
    if(receipt.host!==plan.host || receipt.version!==plan.version || receipt.witSha256!==(plan.wit||plan.asset).sha256 || (receipt.archiveSha256||receipt.sourceSha256||receipt.wheelSha256)!==plan.asset.sha256) throw Error('Python receipt does not match host or pins');
    for(const key of ['compiler','wit']) {
      const value=receipt[key];
      if(typeof value!=='string'||!value) throw Error('Missing Python toolchain path');
      const p=receiptPath(base,value,receipt.schemaVersion);
      if(!p) throw Error('Invalid Python receipt path');
      receipt[key]=p;
      if(typeof p!=='string'||!isAbsolute(p)||!existsSync(p)) throw Error('Missing Python toolchain path');
      const rel=relative(base,realpathSync(p));
      if(isAbsolute(rel)||rel.split(/[\\/]/)[0]==='..') throw Error('Python receipt path escapes installation');
    }
    const r=spawnSync(process.execPath,[join(root,'cli.mjs'),action,...rest],{cwd:root,stdio:'inherit',shell:false,env:{...process.env,WASMUP_COMPONENTIZE_PY:receipt.compiler,WASMUP_PYTHON_WIT:receipt.wit}});
    if(r.error) throw r.error;
    return r.status??1;
  }
}
function main(args) {
  if (['--plan-languages','--install-languages'].includes(args[0])) {
    const steps=languagePlan(args);
    for(const step of steps) console.log('SELECTED: '+step.join(' '));
    if(args[0]==='--install-languages') for(const step of steps) invoke(process.execPath,[join(root,'setup.mjs'),...step]);
    return 0;
  }
  if (args[0]==='--select-cobol' || (['--with','--install-language'].includes(args[0]) && args[1]==='cobol')) return cobolSetup(args,root);
  if (args[1]==='python' && ['--install-language','--with'].includes(args[0])) return pythonSetup(args);
  const host=hosts[process.platform+'/'+process.arch];
  if (!host) throw new Error('Unsupported setup host');
  const [command,base,cInstaller,rustInstaller,cPrefix,plan,install]=host;
  if (isEasySetup(args)) return easySetup(args, root, { installerName: cInstaller, rustInstaller, runPrefix: cPrefix, plan, install });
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
  } else throw new Error('Usage: node setup.mjs [--plan | --plan-core | --install | --install-core | --select <c-run> <rust-run> [tinygo-run]]\nFor Easy Setup, see EASY-SETUP.md for C/C++ and optional-language commands.');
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
try {
  let args=process.argv.slice(2);
  if(args.length===1&&args[0]==='--choose-languages') args=await chooseLanguages();
  process.exitCode=args===null?0:(main(args)??0);
}
catch(e) { console.error('Setup failed: '+e.message); process.exitCode=1; }
