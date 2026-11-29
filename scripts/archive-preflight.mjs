#!/usr/bin/env node
// Read-only metadata gate, deliberately independent of the disabled installer.
// Format references: PKWARE APPNOTE 6.3.10; POSIX ustar (512-byte headers).
import { openSync, fstatSync, readSync, closeSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { archiveEntryPath, sandboxRoot } from './sandbox-preflight.mjs';

export const limits = Object.freeze({ archiveBytes: 32 * 1024 * 1024, tarBytes: 64 * 1024 * 1024,
  entries: 10000, declaredBytes: 1024 * 1024 * 1024 });

function requireSafe(condition, message) {
  if (!condition) throw new Error('Archive preflight rejected: ' + message);
}

function ascii(bytes) {
  requireSafe(bytes.every(byte => byte >= 32 && byte <= 126), 'unsupported or invalid name encoding');
  return bytes.toString('ascii');
}

// A deliberately narrow Windows-safe subset. Reject ambiguity rather than repair it.
export function validateEntryName(name) {
  archiveEntryPath(sandboxRoot, name);
  requireSafe(!/[\\<>:"|?*\x00-\x1f\x7f-\uffff]/u.test(name), 'unsafe Windows name');
  requireSafe(name.length <= 240, 'entry name too long');
  const path = name.endsWith('/') ? name.slice(0, -1) : name;
  for (const part of path.split('/')) {
    requireSafe(!/[. ]$/.test(part), 'trailing dot or space');
    const stem = part.split('.')[0].replace(/[ ]+$/, '');
    requireSafe(!/^(con|prn|aux|nul|com[0-9]|lpt[0-9]|conin\$|conout\$)$/i.test(stem), 'Windows device name');
  }
  return path;
}

function registry() {
  const nodes = new Map();
  let total = 0;
  const entries = [];
  return {
    entries,
    add(name, type, size) {
      requireSafe(entries.length < limits.entries, 'entry count limit');
      const path = validateEntryName(name);
      requireSafe(type === 'directory' || !name.endsWith('/'), 'file has directory name');
      total += size;
      requireSafe(total <= limits.declaredBytes, 'declared size limit');
      const parts = path.split('/');
      for (let i = 1; i <= parts.length; i++) {
        const spelling = parts.slice(0, i).join('/');
        const key = spelling.toLowerCase();
        const last = i === parts.length;
        const existing = nodes.get(key);
        if (existing) {
          requireSafe(existing.spelling === spelling, 'case-insensitive path collision');
          requireSafe(existing.type === 'directory' && (!last || (!existing.explicit && type === 'directory')),
            'duplicate entry or file/directory conflict');
          if (last) existing.explicit = true;
        } else nodes.set(key, { spelling, type: last ? type : 'directory', explicit: last });
      }
      entries.push({ name, type, size });
    },
  };
}

function zip(bytes) {
  // Only single-disk ZIP32 with no comments, extras, encryption or descriptors.
  const end = bytes.length - 22;
  requireSafe(end >= 0 && bytes.readUInt32LE(end) === 0x06054b50, 'ZIP end record or unsupported comment');
  const count = bytes.readUInt16LE(end + 10);
  const start = bytes.readUInt32LE(end + 16);
  requireSafe(bytes.readUInt16LE(end + 4) === 0 && bytes.readUInt16LE(end + 6) === 0 &&
    bytes.readUInt16LE(end + 8) === count && count !== 0xffff && count <= limits.entries &&
    bytes.readUInt16LE(end + 20) === 0 && start + bytes.readUInt32LE(end + 12) === end,
  'ZIP disk, count or central-directory bounds');
  const result = registry();
  let central = start;
  let local = 0;
  for (let i = 0; i < count; i++) {
    requireSafe(central + 46 <= end && bytes.readUInt32LE(central) === 0x02014b50, 'ZIP central header');
    const host = bytes[central + 5];
    const version = bytes.readUInt16LE(central + 6);
    const flags = bytes.readUInt16LE(central + 8);
    const method = bytes.readUInt16LE(central + 10);
    const compressed = bytes.readUInt32LE(central + 20);
    const size = bytes.readUInt32LE(central + 24);
    const nameLength = bytes.readUInt16LE(central + 28);
    const attrs = bytes.readUInt32LE(central + 38);
    requireSafe((host === 0 || host === 3) && version <= 20 && (flags & ~0x800) === 0 &&
      (method === 0 || method === 8), 'unsupported ZIP host, version, flags or compression');
    requireSafe(bytes.readUInt16LE(central + 30) === 0 && bytes.readUInt16LE(central + 32) === 0 &&
      bytes.readUInt16LE(central + 34) === 0, 'ZIP extra metadata, comments or split disk');
    requireSafe(central + 46 + nameLength <= end, 'truncated ZIP name');
    const nameBytes = bytes.subarray(central + 46, central + 46 + nameLength);
    const name = ascii(nameBytes);
    const unixType = (attrs >>> 16) & 0xf000;
    const directory = name.endsWith('/');
    // Reject all special Unix types and DOS volume/reparse/device attributes.
    requireSafe((unixType === 0 || unixType === 0x8000 || unixType === 0x4000) && !(attrs & 0x0e000000) &&
      (attrs & 0xffff & ~0x37) === 0, 'ZIP link or special file attributes');
    requireSafe((unixType !== 0x4000 || directory) && (unixType !== 0x8000 || !directory) &&
      (!(attrs & 0x10) || directory), 'ZIP directory attributes disagree');
    requireSafe(!directory || (size === 0 && compressed === 0 && method === 0), 'ZIP directory has payload');
    requireSafe(method !== 0 || size === compressed, 'ZIP stored sizes disagree');
    requireSafe(bytes.readUInt32LE(central + 42) === local && local + 30 <= start &&
      bytes.readUInt32LE(local) === 0x04034b50, 'ZIP local offset, overlap or hidden data');
    requireSafe(bytes.subarray(local + 4, local + 26).equals(bytes.subarray(central + 6, central + 28)) &&
      bytes.readUInt16LE(local + 26) === nameLength && bytes.readUInt16LE(local + 28) === 0,
    'ZIP local/central metadata disagree or local extra metadata');
    const dataStart = local + 30 + nameLength;
    requireSafe(dataStart + compressed <= start && bytes.subarray(local + 30, dataStart).equals(nameBytes),
      'ZIP local name disagrees or payload truncated');
    result.add(name, directory ? 'directory' : 'file', size);
    local = dataStart + compressed;
    central += 46 + nameLength;
  }
  requireSafe(central === end && local === start, 'ZIP unlisted records or trailing data');
  return result.entries;
}

function tarString(header, start, length) {
  const bytes = header.subarray(start, start + length);
  const nul = bytes.indexOf(0);
  requireSafe(nul < 0 || bytes.subarray(nul).every(byte => byte === 0), 'tar string has data after NUL');
  return ascii(nul < 0 ? bytes : bytes.subarray(0, nul));
}

function octal(header, start, length) {
  const text = header.subarray(start, start + length).toString('latin1');
  requireSafe(/^[0-7]+[\x00 ]*$/.test(text), 'unsupported or invalid tar numeric field');
  const value = Number.parseInt(text, 8);
  requireSafe(Number.isSafeInteger(value), 'tar numeric overflow');
  return value;
}

function tarGzip(bytes) {
  // Decompression is bounded and memory-only; no entry is extracted to disk.
  const tar = gunzipSync(bytes, { maxOutputLength: limits.tarBytes });
  requireSafe(tar.length >= 1024 && tar.length % 512 === 0, 'tar block size or terminator');
  const result = registry();
  let offset = 0;
  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512);
    if (header.every(byte => byte === 0)) {
      requireSafe(offset + 1024 <= tar.length && tar.subarray(offset).every(byte => byte === 0),
        'tar missing end blocks or hidden trailing data');
      return result.entries;
    }
    let sum = 0;
    for (let i = 0; i < 512; i++) sum += i >= 148 && i < 156 ? 32 : header[i];
    requireSafe(octal(header, 148, 8) === sum, 'tar header checksum');
    requireSafe(header.subarray(257, 265).equals(Buffer.from('ustar\x0000')), 'unsupported tar format');
    const type = header[156];
    requireSafe(type === 0 || type === 48 || type === 53, 'tar link, extension or special entry type');
    requireSafe(tarString(header, 157, 100) === '', 'tar link target on regular entry');
    const mode = octal(header, 100, 8);
    requireSafe((mode & ~0o777) === 0, 'tar special mode bits');
    for (const [start, length] of [[108, 8], [116, 8], [136, 12], [329, 8], [337, 8]]) octal(header, start, length);
    requireSafe(header.subarray(500).every(byte => byte === 0), 'tar unsupported header tail');
    const prefix = tarString(header, 345, 155);
    const name = tarString(header, 0, 100);
    requireSafe(name.length > 0, 'empty tar entry name');
    const size = octal(header, 124, 12);
    const directory = type === 53;
    requireSafe(!directory || size === 0, 'tar directory has payload');
    result.add(prefix ? prefix + '/' + name : name, directory ? 'directory' : 'file', size);
    const dataEnd = offset + 512 + size;
    const next = offset + 512 + Math.ceil(size / 512) * 512;
    requireSafe(next <= tar.length && tar.subarray(dataEnd, next).every(byte => byte === 0),
      'tar truncated payload or nonzero padding');
    offset = next;
  }
  throw new Error('Archive preflight rejected: missing tar end blocks');
}

export function preflightArchive(archivePath) {
  const format = archivePath.endsWith('.tar.gz') ? 'tar.gz' : archivePath.endsWith('.zip') ? 'zip' : null;
  requireSafe(format, 'expected .zip or .tar.gz');
  // Read one bounded snapshot from one descriptor; never invoke external archivers.
  const fd = openSync(archivePath, 'r');
  let bytes;
  try {
    const stat = fstatSync(fd);
    requireSafe(stat.isFile() && stat.size <= limits.archiveBytes, 'archive file size limit or not a file');
    bytes = Buffer.alloc(stat.size);
    let position = 0;
    while (position < bytes.length) {
      const count = readSync(fd, bytes, position, bytes.length - position, position);
      requireSafe(count > 0, 'archive changed during read');
      position += count;
    }
    const after = fstatSync(fd);
    requireSafe(after.size === stat.size && after.mtimeMs === stat.mtimeMs && after.ctimeMs === stat.ctimeMs,
      'archive changed during read');
  } finally { closeSync(fd); }
  const entries = format === 'zip' ? zip(bytes) : tarGzip(bytes);
  return { mode: 'archive-preflight', readOnly: true, status: 'PASS', format, entries,
    notice: 'Metadata only. No trust, ZIP payload integrity, destination safety or extraction is established. Installation remains disabled.' };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    requireSafe(process.argv.length === 3, 'usage: node scripts/archive-preflight.mjs <local.zip|local.tar.gz>');
    console.log(JSON.stringify(preflightArchive(process.argv[2]), null, 2));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
