#!/usr/bin/env node
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const VERSION = '0.17.1';
const SOURCE = 'https://ziglang.org/download/index.json';
const architectures = { x64: 'x86_64', arm64: 'aarch64' };
const platforms = { win32: 'windows', linux: 'linux', darwin: 'macos' };

export function zigPlan(host, pins = JSON.parse(readFileSync(
  new URL('./scripts/official-pins-zig.json', import.meta.url), 'utf8'
))) {
  const [platform, arch, extra] = host.split('/');
  if (extra !== undefined || !Object.hasOwn(platforms, platform) || !Object.hasOwn(architectures, arch)) {
    throw new Error(`Unsupported Zig host: ${host}`);
  }
  if (pins.zig !== VERSION || pins.source !== SOURCE) throw new Error('Unexpected Zig release metadata');

  const releaseHost = `${architectures[arch]}-${platforms[platform]}`;
  const pin = pins.hosts?.[releaseHost];
  if (typeof pin?.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(pin.sha256) ||
      !Number.isSafeInteger(pin.size) || pin.size <= 0 || pin.size > 128 * 1024 ** 2) {
    throw new Error(`Invalid exact Zig pin for ${releaseHost}`);
  }

  const directory = `zig-${releaseHost}-${VERSION}`;
  const format = platform === 'win32' ? 'zip' : 'tar.xz';
  const archive = `${directory}.${format}`;
  return {
    host,
    version: VERSION,
    source: SOURCE,
    asset: {
      archive, directory, format, url: `https://ziglang.org/download/${VERSION}/${archive}`,
      sha256: pin.sha256, size: pin.size,
    },
    target: 'wasm32-wasi',
    destination: '.sandbox/zig-setup-<unique-id>',
    readOnly: true,
  };
}

// Node resolves the entry module through symlinks (for example macOS /var).
// Compare canonical file names so invocation through an alias still emits JSON.
if (process.argv[1] && existsSync(process.argv[1]) &&
    realpathSync.native(process.argv[1]) === realpathSync.native(fileURLToPath(import.meta.url))) {
  const [mode, option, host, extra] = process.argv.slice(2);
  try {
    if (mode !== '--plan' || (option !== undefined && (option !== '--host' || !host || extra !== undefined))) {
      throw new Error('Usage: node zig-plan.mjs --plan [--host <platform/arch>]');
    }
    console.log(JSON.stringify(zigPlan(host ?? `${process.platform}/${process.arch}`), null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
