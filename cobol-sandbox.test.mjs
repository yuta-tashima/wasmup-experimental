import test from 'node:test';
import assert from 'node:assert/strict';
import {chmodSync,lstatSync,mkdtempSync,realpathSync,rmdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ensureCobolSandbox} from './cobol-setup.mjs';

test('COBOL sandbox is created privately and can be reused',()=>{
 const root=mkdtempSync(join(realpathSync.native(tmpdir()),'wasmup-cobol-mode-'));
 const sandbox=join(root,'.sandbox');
 try{
  ensureCobolSandbox(sandbox);
  if(process.platform!=='win32')assert.equal(lstatSync(sandbox).mode&0o7777,0o700);
  ensureCobolSandbox(sandbox);
 }finally{
  rmdirSync(sandbox);
  rmdirSync(root);
 }
});

test('COBOL rejects an existing nonprivate sandbox without changing permissions',{skip:process.platform==='win32'},()=>{
 const root=mkdtempSync(join(realpathSync.native(tmpdir()),'wasmup-cobol-mode-'));
 const sandbox=join(root,'.sandbox');
 try{
  ensureCobolSandbox(sandbox);
  chmodSync(sandbox,0o755);
  assert.throws(()=>ensureCobolSandbox(sandbox),/0700/);
  assert.equal(lstatSync(sandbox).mode&0o7777,0o755);
 }finally{
  rmdirSync(sandbox);
  rmdirSync(root);
 }
});
