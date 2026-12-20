import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { buildStandardGo, selectStandardGo, standardGoEnv, standardGoSdkFromReceipt, standardGoVersion } from './go-standard.mjs';
import { readFileSync, realpathSync } from 'node:fs';
import { detect, main } from './cli.mjs';

test('standard Go keeps host overrides and network tools out of the build environment', () => {
  const env = standardGoEnv({ root: '/example/go' }, '/example/cache', '/example/build', true);
  for (const [key, value] of Object.entries({
    GOOS: 'wasip1', GOARCH: 'wasm', CGO_ENABLED: '0', GOTOOLCHAIN: 'local',
    GOPROXY: 'off', GOSUMDB: 'off', GOENV: 'off', GOWORK: 'off',
    GOFLAGS: '-mod=readonly', GOVCS: '*:off',
  })) assert.equal(env[key], value, key);
  assert.equal(standardGoEnv({root:'/example/go'}, '/cache', '/build', false).GO111MODULE, 'off');
});

test('explicit Go root does not change the legacy .go default', () => {
  assert.equal(detect('main.go').compiler, 'tinygo');
  assert.throws(() => selectStandardGo('relative/go'), /absolute/);
  assert.equal(main(['--go-root', join(tmpdir(), 'not-a-sdk'), 'doctor']), 2);
});

test('Go SDK version and host are checked, and both single/module builds are offline', t => {
  const root = mkdtempSync(join(realpathSync.native(tmpdir()), 'wasmup-standard-go-unit-'));
  const goRoot = join(root, 'go'), bin = join(goRoot, 'bin'), src = join(goRoot, 'src');
  const work = join(root, 'work'), workspace = join(work, 'workspace'), source = join(root, 'source');
  const dirs = [goRoot, bin, src, work, workspace, source];
  for (const dir of dirs) mkdirSync(dir);
  const go = join(bin, process.platform === 'win32' ? 'go.exe' : 'go');
  const file = join(source, 'main.go'), manifest = join(source, 'go.mod');
  const files = [go, file, manifest];
  const buildDirs = [];
  const cache = join(workspace, 'go-standard-cache-' + standardGoVersion);
  t.after(() => {
    for (const f of files) unlinkSync(f);
    for (const d of buildDirs.reverse()) rmdirSync(d);
    for (const child of ['build', 'gopath', 'modules']) rmdirSync(join(cache, child));
    rmdirSync(cache);
    for (const d of dirs.reverse()) rmdirSync(d);
    rmdirSync(root);
  });
  writeFileSync(go, '');
  writeFileSync(file, 'package main\nfunc main() {}\n');
  writeFileSync(manifest, 'module example.test/demo\ngo 1.24\n');
  const os = { win32:'windows', linux:'linux', darwin:'darwin' }[process.platform];
  const arch = { x64:'amd64', arm64:'arm64' }[process.arch];
  assert.throws(() => selectStandardGo(goRoot, () => ({ status: 0, stdout: 'go version go0.0.0 linux/amd64' })), /Expected go version/);
  const tool = selectStandardGo(goRoot, (cmd, args) => {
    assert.deepEqual(args, ['version']);
    assert.equal(cmd, go);
    return { status: 0, stdout: 'go version go' + standardGoVersion + ' ' + os + '/' + arch + '\n' };
  });
  for (const project of [false, true]) {
    const output = buildStandardGo(project ? manifest : file, {root:work}, tool, {
      project, spawn(cmd,args,opts) {
        assert.equal(cmd, go);
        assert.ok(args.includes('-trimpath'));
        assert.ok(args.includes('-buildvcs=false'));
        assert.equal(args.at(-1), project ? '.' : file);
        assert.equal(opts.env.GO111MODULE, project ? 'on' : 'off');
        assert.equal(opts.env.GOPROXY, 'off');
        assert.equal(opts.shell, false);
        const out = args[args.indexOf('-o') + 1];
        buildDirs.push(dirname(out));
        files.push(out);
        writeFileSync(out, Buffer.from([0,97,115,109,1,0,0,0]));
        return {status:0};
      },
    });
    assert.match(output, /main\.wasm$/);
  }
});

test('Go Easy Setup requires a matching successful receipt and fixed SDK root', t => {
  const root = mkdtempSync(join(realpathSync.native(tmpdir()), 'wasmup-go-receipt-'));
  const dirs = [join(root,'tools'),join(root,'tools','go'),join(root,'tools','go','go')];
  for (const dir of dirs) mkdirSync(dir);
  const file=join(root,'result.json');
  t.after(()=>{unlinkSync(file);for(const dir of dirs.reverse())rmdirSync(dir);rmdirSync(root);});
  const pins=JSON.parse(readFileSync(new URL('./scripts/official-pins-go.json',import.meta.url),'utf8'));
  const host=process.platform+'/'+process.arch, asset=pins.hosts[host];
  const receipt={schemaVersion:1,status:'PASS',host,version:pins.version,sdkRoot:'tools/go/go',
    asset:{archive:asset.archive,sha256:asset.sha256,entries:2}};
  writeFileSync(file,JSON.stringify(receipt));
  assert.equal(standardGoSdkFromReceipt(root),dirs[2]);
  for(const invalid of [
    {...receipt,status:'FAIL'},
    {...receipt,sdkRoot:'../elsewhere'},
    {...receipt,asset:{...receipt.asset,sha256:'bad'}},
  ]){
    writeFileSync(file,JSON.stringify(invalid));
    assert.throws(()=>standardGoSdkFromReceipt(root),/successful pinned standard Go/);
  }
});
