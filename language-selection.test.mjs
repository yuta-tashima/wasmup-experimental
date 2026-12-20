import test from 'node:test';
import assert from 'node:assert/strict';
import {languagePlan} from './language-selection.mjs';
test('C and C++ share a single step; no COBOL unless selected',()=>assert.deepEqual(languagePlan(['--plan-languages','c','cpp','rust'],'win32','x64'),[['--install-c-cpp'],['--install-language','rust']]));
test('COBOL alone does not install other languages',()=>assert.deepEqual(languagePlan(['--install-languages','cobol'],'win32','x64'),[['--install-language','cobol']]));
test('invalid and unsupported selections fail before installation',()=>{
 for(const names of [[],['c','c'],['invalid'],['assemblyscript']])assert.throws(()=>languagePlan(['--install-languages',...names],'win32','x64'));
 assert.throws(()=>languagePlan(['--install-languages','cobol'],'win32','arm64'));
 assert.throws(()=>languagePlan(['--install-languages','tinygo'],'win32','arm64'));
});

test('standard Go is independently selectable on six native host targets',()=>{
 for(const host of ['win32','linux','darwin'])for(const arch of ['x64','arm64']){
  assert.deepEqual(languagePlan(['--install-languages','go'],host,arch),[['--install-language','go']]);
 }
});

test('Fortran is independently selectable on five native installer candidates',()=>{
 assert.deepEqual(languagePlan(['--install-languages','fortran'],'win32','x64'),[['--install-language','fortran']]);
 assert.deepEqual(languagePlan(['--plan-languages','c','fortran'],'win32','x64'),[['--install-c-cpp'],['--install-language','fortran']]);
 for(const host of ['win32','linux','darwin'])for(const arch of ['x64','arm64']){
  if(host==='win32'&&arch==='arm64')assert.throws(()=>languagePlan(['--install-languages','fortran'],host,arch),/No native Fortran installer/);
  else assert.deepEqual(languagePlan(['--install-languages','fortran'],host,arch),[['--install-language','fortran']]);
 }
});

test('Jco language choices use one shared opt-in install on six candidates',()=>{
 const npm=['--npm-cli','/native/npm-cli.js'];
 for(const host of ['win32','linux','darwin'])for(const arch of ['x64','arm64']){
  assert.deepEqual(languagePlan(['--plan-languages','javascript','typescript',...npm],host,arch),[['--install-language','javascript',...npm]]);
  assert.deepEqual(languagePlan(['--plan-languages','typescript',...npm],host,arch),[['--install-language','typescript',...npm]]);
  assert.deepEqual(languagePlan(['--plan-languages','assemblyscript','typescript',...npm],host,arch),[['--install-language','assemblyscript',...npm],['--install-language','typescript',...npm]]);
 }
 assert.throws(()=>languagePlan(['--plan-languages','javascript'],'win32','x64'),/requires? --npm-cli/);
 assert.throws(()=>languagePlan(['--plan-languages','javascript',...npm],'linux','riscv64'),/No native Jco installer/);
});
