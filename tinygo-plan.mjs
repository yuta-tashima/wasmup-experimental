#!/usr/bin/env node
// Read-only plan for the pinned TinyGo trial; no network or installation.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const hosts = {
  'win32/x64': ['windows-amd64.zip','x86_64-windows'],
  'linux/x64': ['linux-amd64.tar.gz','x86_64-linux'],
  'linux/arm64': ['linux-arm64.tar.gz','aarch64-linux'],
  'darwin/arm64': ['darwin-arm64.tar.gz','arm64-macos'],
  'darwin/x64': ['darwin-amd64.tar.gz','x86_64-macos'],
};
export function tinyGoPlan(host, pins = JSON.parse(readFileSync(new URL('./scripts/official-pins-tinygo.json', import.meta.url),'utf8'))) {
  if (!Object.hasOwn(hosts,host)) throw new Error('Unsupported TinyGo host: '+host);
  if (pins.tinygo !== '0.44.0' || pins.go !== '1.27.4' || pins.binaryen !== '133') throw new Error('Unexpected version pins');
  const [suffix,binaryHost] = hosts[host];
  const expected = [
    ['tinygo','tinygo0.44.0.'+suffix,'https://github.com/tinygo-org/tinygo/releases/download/v0.44.0/'],
    ['go','go1.27.4.'+suffix,'https://go.dev/dl/'],
    ['binaryen','binaryen-version_133-'+binaryHost+'.tar.gz','https://github.com/WebAssembly/binaryen/releases/download/version_133/'],
  ];
  const assets = pins.hosts?.[host];
  if (!Array.isArray(assets) || assets.length !== expected.length) throw new Error('Invalid asset list');
  for (const [i,[name,archive,prefix]] of expected.entries()) {
    const a=assets[i];
    if (a?.name !== name || a.archive !== archive || a.url !== prefix+archive ||
        typeof a.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(a.sha256)) throw new Error('Invalid exact pin: '+name);
  }
  return {host,versions:{tinygo:pins.tinygo,go:pins.go,binaryen:pins.binaryen},assets,
    target:'wasi',destination:'.sandbox/tinygo-setup-<unique-id>',readOnly:true,
    note:'Installation and compatibility verification are not implemented by this plan.'};
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args=process.argv.slice(2);
    if (args.length > 1 || (args.length === 1 && args[0] !== '--plan')) throw new Error('Usage: node tinygo-plan.mjs [--plan]');
    console.log(JSON.stringify(tinyGoPlan(process.platform+'/'+process.arch),null,2));
  } catch(e) { console.error(e.message); process.exitCode=2; }
}
