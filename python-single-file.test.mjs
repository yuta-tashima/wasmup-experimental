import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateWrapper, buildPython } from './python-single-file.mjs';
const root = mkdtempSync(join(tmpdir(), 'wasmup-python-test-'));
const source = join(root, 'main.py');
const output = join(root, 'main.wasm');
const bytes = Buffer.from('print("hello")\n');
writeFileSync(source, bytes);
test('wrapper preserves source and embeds exact bytes', () => {
  const dir = join(root, 'wrapper');
  generateWrapper(source, dir);
  assert.deepEqual(readFileSync(join(dir, 'wasmup_user_script.py')), bytes);
  assert.ok(readFileSync(join(dir, 'wasmup_entry.py'), 'utf8').includes(bytes.toString('base64')));
});
test('missing arguments', () => assert.throws(() => buildPython(), /Usage/));
test('missing source', () => assert.throws(() => buildPython(join(root,'missing.py'),output), /source file/));
test('missing compiler', () => assert.throws(() => buildPython(source,output), /executable not found/));
test('missing WIT', () => assert.throws(() => buildPython(source,output,{compiler:process.execPath}), /WIT definitions/));
test('failed compiler leaves no output', () => {
  assert.throws(() => buildPython(source,output,{compiler:process.execPath,wit:root}), /componentize-py failed/);
  assert.equal(existsSync(output),false);
});
test('existing output is preserved', () => {
  writeFileSync(output,'existing');
  assert.throws(() => buildPython(source,output), /new .wasm/);
  assert.equal(readFileSync(output,'utf8'),'existing');
});
