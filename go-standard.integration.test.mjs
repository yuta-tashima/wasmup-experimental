import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const goRoot = process.env.WASMUP_STANDARD_GO_ROOT;
const common = process.env.WASMUP_STANDARD_GO_COMMON_ROOT;
const enabled = !!goRoot && !!common && isAbsolute(goRoot) && isAbsolute(common);
const opts = { skip: !enabled, timeout: 120000 };
function cli(args, input = '') {
  return spawnSync(process.execPath, [join(root,'cli.mjs'), '--toolchain-root', common,
    '--go-root', goRoot, ...args], { cwd: root, encoding: 'utf8', input, shell:false, timeout: 110000 });
}
function checkOutput(result, expected) {
  assert.equal(result.status, 0, result.stderr || result.error?.message);
  assert.ok(result.stdout.includes(expected), result.stdout);
  const path = /^Built: (.+)\r?$/m.exec(result.stdout)?.[1];
  assert.ok(path);
  const wasm = readFileSync(path);
  assert.ok(WebAssembly.validate(wasm));
  const bytes = wasm.toString('latin1').toLowerCase();
  for (const value of [root, goRoot, common, process.env.USERPROFILE, process.env.HOME].filter(v => v && v.length > 5)) {
    for (const spelling of [value, value.replaceAll('\\','/')]) {
      assert.ok(!bytes.includes(spelling.toLowerCase()), 'known host path in Wasm');
    }
  }
}

test('standard Go single source and local-module project execute in selected Wasmtime', opts, () => {
  checkOutput(cli(['run', join(root,'hello_go.go')]), 'Hello from Go WASMUP');
  checkOutput(cli(['run-project', join(root,'examples','project-go','go.mod')]), 'Hello from a WASMUP Go project');
});

test('standard Go goroutine, JSON, stdin, args, and explicit directory work', opts, () => {
  const source = join(root,'examples','standard_go.go');
  const mapping = join(root,'examples','project-go') + '::/input';
  checkOutput(cli(['run', source, '--dir', mapping, '--', 'guest'], 'wasmup\n'), '{"total":15,"input":"wasmup","local":true}');
});

test('standard Go propagates guest exit codes without preopening directories by default', opts, () => {
  const source = join(root,'examples','standard_go.go');
  const bad = cli(['run',source,'--','wrong']);
  assert.equal(bad.status,7,bad.stderr || bad.stdout);
  assert.match(bad.stderr,/expected guest argument/);
  const noDir = cli(['run',source,'--','guest'],'wasmup\n');
  assert.equal(noDir.status,8,noDir.stderr || noDir.stdout);
  assert.match(noDir.stderr,/explicit input directory required/);
});
