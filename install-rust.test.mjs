import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, copyFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';

const root = dirname(fileURLToPath(import.meta.url));
const skip = process.platform !== 'win32';
test('Rust installer plan is read-only and pins versions and digests', { skip }, () => {
  const cwd = mkdtempSync(join(tmpdir(), 'wasmup-rust-plan-'));
  try {
    copyFileSync(join(root, 'install-rust.ps1'), join(cwd, 'install-rust.ps1'));
    const r = spawnSync('powershell.exe', ['-NoProfile', '-File', join(cwd, 'install-rust.ps1'), '-Plan'], { cwd, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /Rustup: 1\.29\.2/);
    assert.match(r.stdout, /1\.99\.1-x86_64-pc-windows-gnu/);
    assert.match(r.stdout, /wasm32-wasip1/);
    assert.match(r.stdout, /Bootstrap SHA256: d2845ad914acf5add202100c0a7ddf19ab1c3e52521e12841bafff13888e49bb/);
    assert.match(r.stdout, /Manifest SHA256: fb152be80975c194aa5fc684b2aec3a6e14e2b855efe2faa4e5f8ae6e590f463/);
    assert.match(r.stdout, /PLAN ONLY/);
    assert.deepEqual(readdirSync(cwd), ['install-rust.ps1']);
  } finally { rmSync(cwd, { recursive: true, force: true }); }
});
