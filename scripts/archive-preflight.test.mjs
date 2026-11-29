import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync, deflateRawSync } from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { preflightArchive, limits } from './archive-preflight.mjs';
import { projectRoot } from './sandbox-preflight.mjs';

// No cleanup: retain every synthetic fixture for review. Reject redirected ancestors.
let fixtures = realpathSync(projectRoot);
for (const segment of ['.sandbox', 'workspace']) {
  fixtures = join(fixtures, segment);
  try {
    const info = lstatSync(fixtures);
    assert.ok(info.isDirectory() && !info.isSymbolicLink());
    assert.equal(realpathSync(fixtures).toLowerCase(), fixtures.toLowerCase());
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    mkdirSync(fixtures);
  }
}
fixtures = join(fixtures, 'archive-preflight-' + randomUUID());
mkdirSync(fixtures);
const snapshots = [];
function fixture(bytes, extension) {
  const path = join(fixtures, `${snapshots.length} [synthetic].${extension}`);
  writeFileSync(path, bytes, { flag: 'wx' });
  snapshots.push({ path, bytes, mtimeMs: statSync(path).mtimeMs });
  return path;
}
function check(bytes, format = 'zip') { return preflightArchive(fixture(bytes, format)); }
function rejects(bytes, format = 'zip', pattern) {
  assert.throws(() => check(bytes, format), pattern);
}

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function zip(entries) {
  const locals = [], centrals = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name);
    const localName = Buffer.from(entry.localName ?? entry.name);
    const data = Buffer.from(entry.data ?? '');
    const compressed = entry.method === 8 ? deflateRawSync(data) : data;
    const extra = entry.extra ?? Buffer.alloc(0);
    const localExtra = entry.localExtra ?? extra;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(entry.flags ?? 0, 6);
    local.writeUInt16LE(entry.method ?? 0, 8);
    local.writeUInt32LE(crc32(data), 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(entry.size ?? data.length, 22);
    local.writeUInt16LE(localName.length, 26);
    local.writeUInt16LE(localExtra.length, 28);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50);
    central.writeUInt16LE(0x0314, 4);
    local.copy(central, 6, 4, 26);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(extra.length, 30);
    central.writeUInt32LE(entry.attrs ?? ((entry.name.endsWith('/') ? 0x41ed0010 : 0x81a40020) >>> 0), 38);
    central.writeUInt32LE(offset, 42);
    locals.push(local, localName, localExtra, compressed);
    centrals.push(central, name, extra);
    offset += local.length + localName.length + localExtra.length + compressed.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

function tarHeader(entry) {
  const header = Buffer.alloc(512);
  function text(value, at, size) { Buffer.from(value).copy(header, at, 0, size); }
  function octal(value, at, size) { text(value.toString(8).padStart(size - 1, '0') + '\0', at, size); }
  text(entry.name, 0, 100);
  octal(entry.mode ?? 0o755, 100, 8);
  octal(0, 108, 8); octal(0, 116, 8);
  octal(entry.size ?? Buffer.byteLength(entry.data ?? ''), 124, 12);
  octal(0, 136, 12);
  header.fill(32, 148, 156);
  header[156] = (entry.type ?? (entry.name.endsWith('/') ? '5' : '0')).charCodeAt(0);
  text(entry.link ?? '', 157, 100);
  text('ustar\0' + '00', 257, 8);
  octal(0, 329, 8); octal(0, 337, 8);
  text(entry.prefix ?? '', 345, 155);
  if (entry.edit) entry.edit(header);
  header.fill(32, 148, 156);
  octal(header.reduce((a, b) => a + b, 0), 148, 8);
  return header;
}
function tar(entries, tail = Buffer.alloc(1024)) {
  return Buffer.concat([...entries.flatMap(entry => {
    const data = Buffer.from(entry.data ?? '');
    return [tarHeader(entry), data, Buffer.alloc((512 - data.length % 512) % 512)];
  }), tail]);
}
const tgz = entries => gzipSync(tar(entries));

test('accepts nested ZIP stored/deflated files and ustar prefix/directory entries', () => {
  const entries = [{ name: 'sdk/' }, { name: 'sdk/bin/clang.exe', data: 'synthetic executable bytes' }];
  const report = check(zip(entries));
  assert.deepEqual(report.entries.map(e => e.type), ['directory', 'file']);
  assert.equal(report.status, 'PASS');
  assert.equal(report.readOnly, true);
  assert.equal(check(zip([{ name: 'deflated.txt', data: 'example', method: 8 }])).entries[0].size, 7);
  const result = check(tgz([...entries, { name: 'readme.txt', prefix: 'sdk', data: 'hello' }]), 'tar.gz');
  assert.equal(result.entries[2].name, 'sdk/readme.txt');
  assert.equal(result.format, 'tar.gz');
});

const unsafeNames = ['../escape', 'a/../escape', '..\\escape', 'a\\..\\escape', '/absolute',
  'C:/absolute', 'C:relative', '\\rooted', '//server/share', '\\\\server\\share', '\\\\?\\C:\\file',
  './file', 'a//b', '', 'file:stream', 'a\0b', 'a\nb', 'a./b', 'a /b', 'CON', 'nul.txt',
  'dir/LPT1.exe', 'COM0', 'CONIN$', 'nul .txt', 'file?', 'file*', 'a<b', 'a|b', 'a"b', 'café', 'a'.repeat(241)];
test('both formats reject traversal, absolute, UNC, ADS, device and ambiguous Windows paths', () => {
  for (const name of unsafeNames) {
    rejects(zip([{ name }]));
    // Long names need a prefix to represent the full name in ustar.
    const entry = name.length > 100 ? { prefix: name.slice(0, 150), name: name.slice(150) } : { name };
    rejects(tgz([entry]), 'tar.gz');
  }
  rejects(tgz([{ prefix: '../outside', name: 'file' }]), 'tar.gz');
  rejects(tgz([{ prefix: 'safe', name: '', type: '5' }]), 'tar.gz', /empty tar/);
});

test('both formats reject duplicates, case aliases, file ancestors and file/directory conflicts', () => {
  for (const names of [['a', 'a'], ['a/', 'a/'], ['A', 'a'], ['A/x', 'a/y'], ['a', 'a/b'],
    ['a/b', 'a'], ['a/', 'a'], ['a', 'a/']]) {
    const entries = names.map(name => ({ name }));
    rejects(zip(entries)); rejects(tgz(entries), 'tar.gz');
  }
  assert.equal(check(zip([{ name: 'a/b' }, { name: 'a/' }])).entries.length, 2);
});

test('tar rejects symlinks and hardlinks regardless of target containment or ordering', () => {
  for (const type of ['1', '2']) for (const link of ['safe', '../outside', '/absolute', 'C:/outside', '']) {
    for (const entries of [[{ name: 'link', type, link }],
      [{ name: 'safe' }, { name: 'link', type, link }],
      [{ name: 'link', type, link }, { name: 'link/child' }]]) rejects(tgz(entries), 'tar.gz', /entry type/);
  }
  rejects(tgz([{ name: 'regular', link: '../outside' }]), 'tar.gz', /link target/);
});

test('tar rejects extension headers (PAX/GNU path and link overrides), special files and modes', () => {
  for (const type of ['x', 'g', 'L', 'K', 'S', '3', '4', '6', '7']) {
    rejects(tgz([{ name: 'metadata', type, data: 'path=../outside\nlinkpath=../outside\n' }]), 'tar.gz', /entry type/);
  }
  rejects(tgz([{ name: 'file', mode: 0o4755 }]), 'tar.gz', /mode bits/);
  rejects(tgz([{ name: 'directory/', data: 'unexpected' }]), 'tar.gz', /directory has payload/);
  rejects(tgz([{ name: 'regular/', type: '0' }]), 'tar.gz', /directory name/);
});

test('ZIP rejects Unix links, special types and Windows reparse attributes', () => {
  for (const attrs of [0xa1ff0000, 0x21a40000, 0x61a40000, 0xc1a40000, 0x00000400, 0x89ed0020]) {
    rejects(zip([{ name: 'link', data: '../outside', attrs }]), 'zip', /attributes/);
  }
  rejects(zip([{ name: 'dir', attrs: 0x41ed0010 }]), 'zip', /attributes disagree/);
  rejects(zip([{ name: 'file/', attrs: 0x81a40020 }]), 'zip', /attributes disagree/);
});

test('ZIP rejects all extra metadata, including Unix hardlink and Unicode name overrides', () => {
  for (const tag of [0x000d, 0x756e, 0x7075, 0x0001, 0xffff]) {
    const extra = Buffer.alloc(8);
    extra.writeUInt16LE(tag); extra.writeUInt16LE(4, 2); extra.write('../x', 4);
    rejects(zip([{ name: 'safe', extra }]), 'zip', /extra metadata/);
    rejects(zip([{ name: 'safe', localExtra: extra }]), 'zip', /extra metadata/);
  }
});

test('ZIP rejects local/central name and size disagreement, flags and unsupported methods', () => {
  rejects(zip([{ name: 'safe', localName: '../x' }]), 'zip', /local name/);
  for (const flags of [1, 8, 0x40, 0x2000]) rejects(zip([{ name: 'safe', flags }]), 'zip', /flags/);
  rejects(zip([{ name: 'safe', method: 99 }]), 'zip', /compression/);
  const bytes = zip([{ name: 'safe', data: 'abc' }]);
  bytes.writeUInt32LE(2, 22);
  rejects(bytes, 'zip', /disagree/);
});

test('ZIP rejects truncation, prepended/trailing bytes, hidden records and ZIP64 sentinels', () => {
  const good = zip([{ name: 'file' }]);
  for (const length of [0, 1, 21, 35, good.length - 1]) rejects(good.subarray(0, length));
  rejects(Buffer.concat([good, Buffer.from('trailing')]));
  rejects(Buffer.concat([Buffer.from('prefix'), good]));
  const hidden = zip([{ name: 'file' }]);
  hidden.writeUInt16LE(0, hidden.length - 12); hidden.writeUInt16LE(0, hidden.length - 14);
  rejects(hidden);
  const zip64 = Buffer.from(good); zip64.writeUInt16LE(0xffff, zip64.length - 12); rejects(zip64);
});

test('ZIP rejects split disks, overlapping offsets, central bounds, comments and conflicting attributes', () => {
  const good = zip([{ name: 'first' }, { name: 'second' }]);
  const end = good.length - 22;
  const central = good.readUInt32LE(end + 16);
  for (const mutate of [
    b => b.writeUInt16LE(1, end + 4),
    b => b.writeUInt16LE(1, end + 6),
    b => b.writeUInt16LE(1, central + 34),
    b => b.writeUInt32LE(1, central + 42),
    b => b.writeUInt32LE(0, central + 46 + 'first'.length + 42),
    b => b.writeUInt32LE(0xffffffff, end + 12),
    b => b.writeUInt16LE(1, central + 32),
    b => b.writeUInt16LE(1, end + 20),
    b => { b[central + 5] = 10; },
    b => b.writeUInt16LE(45, central + 6),
  ]) {
    const bytes = Buffer.from(good); mutate(bytes); rejects(bytes);
  }
  rejects(zip([{ name: 'directory/', data: 'unexpected' }]), 'zip', /directory has payload/);
  rejects(zip([{ name: 'file', attrs: 0x10 }]), 'zip', /attributes disagree/);
});

test('tar rejects bad checksums, truncation, bad numbers, padding and missing terminators', () => {
  const good = tar([{ name: 'file', data: 'abc' }]);
  const corrupt = Buffer.from(good); corrupt[0] ^= 1;
  rejects(gzipSync(corrupt), 'tar.gz', /checksum/);
  for (const bytes of [good.subarray(0, 500), good.subarray(0, 1024),
    Buffer.concat([good, Buffer.alloc(512, 1)]), tar([{ name: 'file', size: 10000 }])]) {
    rejects(gzipSync(bytes), 'tar.gz');
  }
  const badPadding = Buffer.from(good); badPadding[516] = 1; rejects(gzipSync(badPadding), 'tar.gz', /padding/);
  for (const edit of [h => { h[124] = 0x80; }, h => { h[124] = 57; },
    h => { h[257] = 0; }, h => { h[10] = 120; }, h => { h[501] = 1; }]) {
    rejects(tgz([{ name: 'file', edit }]), 'tar.gz');
  }
  const compressed = gzipSync(good); compressed[compressed.length - 8] ^= 1;
  rejects(compressed, 'tar.gz');
  rejects(gzipSync(good).subarray(0, 15), 'tar.gz');
  rejects(Buffer.from('not gzip'), 'tar.gz');
  // Concatenated gzip members must not hide a second archive after tar end blocks.
  rejects(Buffer.concat([gzipSync(good), gzipSync(good)]), 'tar.gz', /trailing data/);
});

test('bounded archive, gzip output, entry count and declared sizes fail closed', () => {
  rejects(Buffer.alloc(limits.archiveBytes + 1), 'zip', /size limit/);
  rejects(gzipSync(Buffer.alloc(limits.tarBytes + 1)), 'tar.gz', /larger than|Cannot create a Buffer/i);
  const entries = Array.from({ length: limits.entries + 1 }, (_, i) => ({ name: `entry${i}` }));
  rejects(zip(entries), 'zip', /count/);
  rejects(tgz(entries), 'tar.gz', /count/);
  rejects(zip([{ name: 'oversize', method: 8, size: limits.declaredBytes + 1 }]), 'zip', /size limit/);
  rejects(tgz([{ name: 'oversize', size: limits.declaredBytes + 1 }]), 'tar.gz', /size limit/);
});

test('CLI is read-only, reports success and exits nonzero without a success report on rejection', () => {
  for (const [bytes, success] of [[zip([{ name: 'safe' }]), true], [zip([{ name: '../bad' }]), false]]) {
    const path = fixture(bytes, 'zip');
    const result = spawnSync(process.execPath, [join(projectRoot, 'scripts', 'archive-preflight.mjs'), path],
      { encoding: 'utf8', timeout: 10000 });
    assert.ifError(result.error);
    assert.equal(result.status, success ? 0 : 1);
    if (success) assert.equal(JSON.parse(result.stdout).readOnly, true);
    else { assert.equal(result.stdout, ''); assert.ok(result.stderr.length > 0); }
  }
  const noArgs = spawnSync(process.execPath, [join(projectRoot, 'scripts', 'archive-preflight.mjs')], { encoding: 'utf8' });
  assert.equal(noArgs.status, 1);
  assert.match(noArgs.stderr, /usage:/);
  assert.throws(() => preflightArchive(join(fixtures, 'missing.zip')), /ENOENT/);
  assert.throws(() => preflightArchive(join(fixtures, 'unsupported.tar')), /expected/);
});

test('all synthetic archives retain bytes and mtimes, with no extracted or extra files', t => {
  assert.equal(readdirSync(fixtures).length, snapshots.length);
  for (const { path, bytes, mtimeMs } of snapshots) {
    assert.deepEqual(readFileSync(path), bytes);
    assert.equal(statSync(path).mtimeMs, mtimeMs);
  }
  t.diagnostic('Retained synthetic archives: ' + fixtures);
});
