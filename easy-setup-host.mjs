import fs, { accessSync, constants, lstatSync, realpathSync } from 'node:fs';
import os from 'node:os';
import { dirname, join } from 'node:path';

const windows = process.platform === 'win32';
const archName = value => ({ amd64: 'x64', x86_64: 'x64', aarch64: 'arm64' })[value.toLowerCase()] ?? value.toLowerCase();

export function samePath(a, b) {
  return windows ? a.toLowerCase() === b.toLowerCase() : a === b;
}

export function ordinaryPath(path, type) {
  const stat = lstatSync(path);
  if (stat.isSymbolicLink() || !(type === 'directory' ? stat.isDirectory() : stat.isFile()) ||
      !samePath(realpathSync.native(path), path)) {
    throw new Error('Expected an ordinary ' + type + ' without redirection: ' + path);
  }
  return stat;
}

export function ordinaryAncestors(path) {
  if (dirname(path) !== path) ordinaryAncestors(dirname(path));
  const stat = ordinaryPath(path, 'directory');
  if (!windows && (stat.mode & 0o022)) throw new Error('Directory is group/world writable: ' + path + '. Use an ordinary, private checkout and receipt path.');
}

export function privateDirectory(path) {
  const stat = ordinaryPath(path, 'directory');
  if (!windows && (stat.uid !== process.getuid() || (stat.mode & 0o7777) !== 0o700)) {
    throw new Error('Directory must belong to the current user and have mode 0700: ' + path + '. Use another private location.');
  }
}

function checked(spawn, executable, args, cwd, instruction) {
  const result = spawn(executable, args, { cwd, encoding: 'utf8', shell: false, timeout: 30000 });
  if (result.error || result.status !== 0) {
    const detail = result.error?.message ?? (result.stderr?.trim() || String(result.signal ?? ('exit ' + result.status)));
    throw new Error(executable + ' failed: ' + detail + '. ' + instruction);
  }
  return result.stdout.trim();
}

export function checkSession(root, spawn) {
  if (windows) {
    const system = process.env.SystemRoot;
    const powershell = join(system || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const args = ['-NoProfile', '-NonInteractive'];
    // The token check accepts an unelevated session, including a UAC-filtered token.
    const command = "$ErrorActionPreference = 'Stop'; " +
      '$principal = [Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent()); ' +
      'if ($principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw "Use a standard-user, unelevated shell." }; ' +
      'if ($PSVersionTable.PSVersion -lt [version]"5.1") { throw "Windows PowerShell 5.1 is required." }; ' +
      '$native = [Runtime.InteropServices.RuntimeInformation]::OSArchitecture.ToString(); ' +
      'if ($env:PROCESSOR_ARCHITEW6432 -eq "ARM64") { $native = "arm64" }; ' +
      '$native; [Runtime.InteropServices.RuntimeInformation]::ProcessArchitecture.ToString(); $env:PROCESSOR_ARCHITECTURE';
    const output = checked(spawn, powershell, [...args, '-Command', command], root,
      'Use inbox Windows PowerShell 5.1 in a standard-user shell.');
    const architectures = output.split(/\s+/).map(archName);
    if (architectures.length !== 3 || architectures.some(arch => arch !== process.arch)) {
      throw new Error('Windows, Node.js and ' + powershell + ' must have the same native architecture (Node.js ' + process.arch + ', probe ' + output.replace(/\s+/g, '/') + ').');
    }
    return [powershell, [...args, '-File']];
  }
  if (process.getuid() === 0 || process.geteuid() === 0) throw new Error('Use a standard-user shell without root privileges.');
  if (typeof os.machine !== 'function') throw new Error('Use native Node.js 22 or later for Easy Setup.');
  const native = os.machine();
  if (archName(native) !== process.arch) throw new Error('Install native Node.js for ' + native + '.');
  if (process.platform === 'darwin' && process.arch === 'x64') {
    const translated = spawn('/usr/sbin/sysctl', ['-in', 'sysctl.proc_translated'], { encoding: 'utf8', timeout: 10000 });
    if (translated.error || translated.signal) throw new Error('Cannot check Rosetta using /usr/sbin/sysctl: ' + (translated.error?.message ?? translated.signal));
    if (translated.stdout?.trim() === '1') throw new Error('Use native Node.js and a shell outside Rosetta.');
  }
  return ['python3', ['-B']];
}

export function checkInstaller(root, target, launcher, installer, plan, spawn) {
  accessSync(target, constants.W_OK);
  const [command, base] = launcher;
  if (windows) {
    for (const name of ['curl.exe', 'tar.exe']) {
      const tool = join(dirname(dirname(dirname(command))), name);
      checked(spawn, tool, name === 'curl.exe' ? ['-q', '--version'] : ['--version'], root,
        'Make the inbox Windows ' + name + ' available.');
    }
  } else {
    const script = 'import platform, struct, sys\n' +
      'if sys.version_info < (3, 12): sys.exit("Python 3.12 or later is required")\n' +
      'import ssl, gzip, lzma, zlib, hashlib\n' +
      'print(platform.machine(), struct.calcsize("P") * 8)';
    const output = checked(spawn, command, ['-I', '-B', '-S', '-c', script], root,
      'Make native Python 3.12+ with ssl, gzip, lzma, zlib and hashlib available as python3 on PATH.');
    const [cpu, bits] = output.split(/\s+/);
    if (archName(cpu) !== process.arch || bits !== '64') throw new Error('Use a native 64-bit python3 matching Node.js ' + process.arch + ' (found ' + output + ').');
  }
  const hint = windows ? 'Use a trusted checkout whose install.ps1 and scripts/c-hello.ps1 are permitted by the current PowerShell policy.' :
    'Check the installer and pins in the trusted checkout.';
  const planArgs = windows ? base : ['-I', '-B', '-S'];
  console.log(checked(spawn, command, [...planArgs, installer, plan], root, hint));
  try {
    const disk = fs.statfsSync(target, { bigint: true });
    console.log('Free space at ' + target + ' is ' + (disk.bavail * disk.bsize / 1048576n) + ' MiB. Allow several GiB for retained archives, tools and builds.');
  } catch (error) {
    console.log('Free space unavailable at ' + target + ' (' + error.message + '). Allow several GiB for retained archives, tools and builds.');
  }
  console.log('Install stages: HTTPS download, SHA256 and archive validation, extraction, installer Hello checks, selected CLI smoke, ready selection. TLS and native tool loading are checked during installation.');
}
