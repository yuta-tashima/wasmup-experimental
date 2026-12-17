import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { readFileSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { basename, join, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
const pins = JSON.parse(readFileSync(new URL('./python-toolchain-pins.json', import.meta.url), 'utf8'));
export function validateNativeHost(platform, arch, machine) {
  const normalized = {x86_64:'x64',amd64:'x64',x64:'x64',aarch64:'arm64',arm64:'arm64'}[String(machine).trim().toLowerCase()];
  const host = platform+'-'+arch;
  if (!pins.hosts[host] || normalized !== arch) throw Error('Unsupported or non-native host: '+host+' / '+machine);
  return host;
}
export function detectNativeHost() {
  let machine;
  if (process.platform==='win32') {
    machine = exec('powershell.exe',['-NoProfile','-NonInteractive','-Command','[System.Runtime.InteropServices.RuntimeInformation]::OSArchitecture.ToString()']);
  } else if (process.platform==='darwin') {
    const translated = spawnSync('sysctl',['-n','sysctl.proc_translated'],{encoding:'utf8',shell:false});
    if (translated.stdout?.trim()==='1') throw Error('Rosetta is not supported');
    machine = exec('uname',['-m']);
  } else if (process.platform==='linux') {
    machine = exec('uname',['-m']);
  } else throw Error('Unsupported platform: '+process.platform);
  return validateNativeHost(process.platform,process.arch,machine);
}
export function verifyBinaryArchitecture(bytes, host) {
  let actual;
  if(host.startsWith('win32-') && bytes.length>=64 && bytes.readUInt16LE(0)===0x5a4d) {
    const p=bytes.readUInt32LE(60);
    if(p<=bytes.length-6 && bytes.readUInt32LE(p)===0x4550) actual={0x8664:'x64',0xaa64:'arm64'}[bytes.readUInt16LE(p+4)];
  } else if(host.startsWith('linux-') && bytes.length>=20 && bytes.readUInt32BE(0)===0x7f454c46 && bytes[4]===2 && bytes[5]===1) {
    actual={62:'x64',183:'arm64'}[bytes.readUInt16LE(18)];
  } else if(host.startsWith('darwin-') && bytes.length>=8 && bytes.readUInt32LE(0)===0xfeedfacf) {
    actual={0x01000007:'x64',0x0100000c:'arm64'}[bytes.readUInt32LE(4)];
  }
  if(!actual || host.split('-').at(-1)!==actual) throw Error('Compiler binary architecture mismatch: '+host);
  return actual;
}
export function archivePlan(host = process.platform + '-' + process.arch) {
  const asset = pins.hosts[host];
  if (!asset || asset.kind !== 'archive') throw Error('No official archive for ' + host);
  return { host, version: pins.version, asset, wit: pins.witSource };
}
function exec(command, args, timeout = 180000) {
  const r = spawnSync(command, args, { encoding: 'utf8', shell: false, timeout });
  if (r.error || r.status !== 0) throw Error(command + ': ' + (r.error?.message || r.stderr || r.status));
  return r.stdout.trim();
}
function acquire(asset, dir, cache) {
  const name = basename(new URL(asset.url).pathname);
  const path = cache ? join(resolve(cache), name) : join(dir, name);
  if (!cache) exec(process.platform === 'win32' ? 'curl.exe' : 'curl', ['--fail','--location','--silent','--show-error','--max-time','120','--output',path,asset.url]);
  if (createHash('sha256').update(readFileSync(path)).digest('hex') !== asset.sha256) throw Error('SHA256 mismatch: ' + name);
  return path;
}
function locate(dir, name) {
  const found = [];
  function walk(path) { for (const e of readdirSync(path,{withFileTypes:true})) { const p=join(path,e.name); if(e.isDirectory()) walk(p); else if(e.isFile() && e.name===name) found.push(p); } }
  walk(dir); if(found.length!==1) throw Error('Expected one '+name); return found[0];
}
export function installArchive(destination, {cache, witCache=cache} = {}) {
  const plan = archivePlan(detectNativeHost());
  mkdirSync(resolve(destination),{recursive:true});
  const root = mkdtempSync(join(resolve(destination),'python-'));
  const compilerArchive = acquire(plan.asset,root,cache);
  const sourceArchive = acquire(plan.wit,root,witCache);
  const bin = join(root,'compiler'), source = join(root,'source');
  mkdirSync(bin); mkdirSync(source);
  exec('tar',['-xf',compilerArchive,'-C',bin]);
  exec('tar',['-xf',sourceArchive,'-C',source]);
  const compiler = locate(bin,'componentize-py'+(process.platform==='win32'?'.exe':''));
  const wit = join(source,'componentize-py-'+plan.version,'wit');
  if (!existsSync(join(wit,'deps'))) throw Error('Missing WIT dependencies');
  verifyBinaryArchitecture(readFileSync(compiler),plan.host);
  const version = exec(compiler,['--version']);
  if (version !== 'componentize-py '+plan.version) throw Error('Unexpected version: '+version);
  const receipt = {host:plan.host,version:plan.version,compiler,wit,archiveSha256:plan.asset.sha256,witSha256:plan.wit.sha256};
  const stored = {...receipt, schemaVersion:2};
  for (const key of ['compiler','wit','python']) if (stored[key]) stored[key]=relative(root,stored[key]).split('\\').join('/');
  writeFileSync(join(root,'receipt.json'),JSON.stringify(stored,null,2),{flag:'wx'});
  return receipt;
}
export function sourcePlan(host = process.platform + '-' + process.arch) {
  const asset = pins.hosts[host];
  if (host !== 'win32-arm64' || asset?.kind !== 'source') throw Error('No native source installation for ' + host);
  return {host, version:pins.version, asset, toolchain:'stable-aarch64-pc-windows-msvc'};
}
export function installSource(destination, {cache} = {}) {
  const plan = sourcePlan(detectNativeHost());
  if (process.env.PROCESSOR_ARCHITECTURE?.toUpperCase() !== 'ARM64') throw Error('Native Windows ARM64 required');
  const rust = exec('rustup',['run',plan.toolchain,'rustc','-vV']);
  if (!rust.includes('host: '+plan.asset.target)) throw Error('Native Rust toolchain required');
  mkdirSync(resolve(destination),{recursive:true});
  const root = mkdtempSync(join(resolve(destination),'python-'));
  const archive = acquire(plan.asset,root,cache);
  const source = join(root,'source'); mkdirSync(source);
  exec('tar',['-xf',archive,'-C',source]);
  const crate = join(source,'componentize-py-'+plan.version);
  const wit = join(crate,'wit');
  if (!existsSync(join(wit,'deps'))) throw Error('Missing WIT dependencies');
  const install = join(root,'install');
  exec('rustup',['run',plan.toolchain,'cargo','install','--path',crate,'--locked','--target',plan.asset.target,'--root',install,'--target-dir',mkdtempSync(join(tmpdir(),'cp-')),'--jobs','2'],2400000);
  const compiler = join(install,'bin','componentize-py.exe');
  const bytes = readFileSync(compiler);
  verifyBinaryArchitecture(bytes,plan.host);
  if (exec(compiler,['--version']) !== 'componentize-py '+plan.version) throw Error('Unexpected compiler version');
  const receipt = {host:plan.host,version:plan.version,compiler,wit,sourceSha256:plan.asset.sha256,witSha256:plan.asset.sha256,compilerSha256:createHash('sha256').update(bytes).digest('hex'),rust};
  const stored = {...receipt, schemaVersion:2};
  for (const key of ['compiler','wit','python']) if (stored[key]) stored[key]=relative(root,stored[key]).split('\\').join('/');
  writeFileSync(join(root,'receipt.json'),JSON.stringify(stored,null,2),{flag:'wx'});
  return receipt;
}
export function wheelPlan(host = process.platform + '-' + process.arch) {
  const asset = pins.hosts[host];
  if (host !== 'darwin-x64' || asset?.kind !== 'wheel') throw Error('No Intel Mac wheel installation for ' + host);
  return {host,version:pins.version,asset,wit:pins.witSource};
}
export function installWheel(destination, {cache, witCache=cache, python='python3'} = {}) {
  const plan = wheelPlan(detectNativeHost());
  const translated = spawnSync('sysctl',['-n','sysctl.proc_translated'],{encoding:'utf8',shell:false});
  if (translated.stdout?.trim()==='1') throw Error('Rosetta is not supported');
  exec(python,['-I','-c','import platform,sys; assert platform.machine()=="x86_64" and sys.version_info >= (3,11)']);
  mkdirSync(resolve(destination),{recursive:true});
  const root = mkdtempSync(join(resolve(destination),'python-'));
  const wheel = acquire(plan.asset,root,cache);
  const archive = acquire(plan.wit,root,witCache);
  const source = join(root,'source'); mkdirSync(source);
  exec('tar',['-xf',archive,'-C',source]);
  const wit = join(source,'componentize-py-'+plan.version,'wit');
  if (!existsSync(join(wit,'deps'))) throw Error('Missing WIT dependencies');
  const venv = join(root,'venv');
  exec(python,['-m','venv',venv]);
  const interpreter = join(venv,'bin','python');
  exec(interpreter,['-I','-m','pip','install','--no-index','--no-deps',wheel]);
  const compiler = join(venv,'bin','componentize-py');
  if (exec(compiler,['--version']) !== 'componentize-py '+plan.version) throw Error('Unexpected compiler version');
  const receipt = {host:plan.host,version:plan.version,compiler,wit,wheelSha256:plan.asset.sha256,witSha256:plan.wit.sha256,python:interpreter};
  const stored = {...receipt, schemaVersion:2};
  for (const key of ['compiler','wit','python']) if (stored[key]) stored[key]=relative(root,stored[key]).split('\\').join('/');
  writeFileSync(join(root,'receipt.json'),JSON.stringify(stored,null,2),{flag:'wx'});
  return receipt;
}
export function installationPlan(host = process.platform + '-' + process.arch) {
  return host==='win32-arm64'?sourcePlan(host):host==='darwin-x64'?wheelPlan(host):archivePlan(host);
}
export function installPythonToolchain(destination, options={}) {
  const plan = installationPlan(detectNativeHost());
  return (plan.asset.kind==='source'?installSource:plan.asset.kind==='wheel'?installWheel:installArchive)(destination,options);
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { if(process.argv[2]==='--plan') console.log(JSON.stringify(installationPlan(process.argv[3]),null,2)); else if(process.argv[2]) { const receipt=installPythonToolchain(process.argv[2],{cache:process.argv[3],witCache:process.argv[4]}); console.log(readFileSync(join(receipt.wit,'..','..','..','receipt.json'),'utf8')); } else throw Error('Usage: install-python-toolchain.mjs destination [archive-cache [wit-cache]]'); } catch(e) {console.error(e.message);process.exitCode=1;}
}