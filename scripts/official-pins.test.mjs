import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const manifest = JSON.parse(readFileSync(new URL('./official-pins.json', import.meta.url), 'utf8'));

test('reviewed official Windows x64 pins match exact upstream assets', () => {
  assert.equal(manifest.schemaVersion, 1);
  assert.equal(manifest.checkedOn, '2026-11-05');
  assert.match(manifest.provenance, /No signature or attestation verification/);
  const expected = [
    ['wasi-sdk', '34', 'WebAssembly/wasi-sdk', 'wasi-sdk-34', 'wasi-sdk-34.0-x86_64-windows.tar.gz',
      'cccb5c323a9b34f0349a9b09e8804a0a7632c68c3310f4b5f437ed57d7e71d8f'],
    ['wasmtime', '50.0.1', 'bytecodealliance/wasmtime', 'v50.0.1', 'wasmtime-v50.0.1-x86_64-windows.zip',
      'c3646ee2de8cfcefe532e75852e1fd2728d78c3fcc43251794803a698d1c30ca'],
  ];
  assert.equal(manifest.assets.length, expected.length);
  for (const [name, version, repository, tag, archive, sha256] of expected) {
    assert.deepEqual(manifest.assets.find(asset => asset.name === name), {
      name, version, archive, sha256,
      url: `https://github.com/${repository}/releases/download/${tag}/${archive}`,
      source: `https://github.com/${repository}/releases/expanded_assets/${tag}`,
    });
  }
});
