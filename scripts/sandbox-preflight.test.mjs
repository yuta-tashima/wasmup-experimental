import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { archiveEntryPath, contained, plan, projectRoot, sandboxRoot } from './sandbox-preflight.mjs';

const toolchains = join(sandboxRoot, 'toolchains');

test('sandbox stays within project', () => {
  assert.equal(contained(projectRoot, sandboxRoot), true);
  assert.equal(contained(sandboxRoot, toolchains), true);
  assert.equal(contained(sandboxRoot, projectRoot), false);
});

test('archive paths allow a normal nested entry', () => {
  assert.equal(archiveEntryPath(toolchains, 'sdk/bin/clang.exe'), join(toolchains, 'sdk', 'bin', 'clang.exe'));
});

for (const unsafe of ['../escape', 'a/../escape', '/absolute', 'C:/outside', '..\\escape', '//server/share', 'a//b', './entry', '', 'a:b']) {
  test('reject unsafe archive entry ' + JSON.stringify(unsafe), () => {
    assert.throws(() => archiveEntryPath(toolchains, unsafe));
  });
}

test('read-only plan points exclusively into sandbox', () => {
  const result = plan();
  assert.equal(result.mode, 'read-only-preflight');
  for (const { path } of Object.values(result.locations)) assert.equal(contained(sandboxRoot, path), true);
  for (const { expected } of Object.values(result.toolchains)) assert.equal(contained(toolchains, expected), true);
});
