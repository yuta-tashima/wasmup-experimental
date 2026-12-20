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
