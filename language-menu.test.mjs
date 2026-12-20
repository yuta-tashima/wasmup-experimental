import test from 'node:test';
import assert from 'node:assert/strict';
import {chooseLanguages} from './language-menu.mjs';
function fixture(answers){
 let closed=false; const prompts=[];
 const input={isTTY:true},output={isTTY:true,write:s=>prompts.push(s)};
 const factory=()=>({question:async p=>{prompts.push(p);return answers.shift()??'';},close:()=>{closed=true;}});
 return {run:()=>chooseLanguages(input,output,factory),closed:()=>closed,prompts};
}
test('select multiple languages and confirm',async()=>{const f=fixture(['1 3','y']);assert.deepEqual(await f.run(),['--install-languages','c','rust']);assert.ok(f.closed());});
test('cancel without installation',async()=>{for(const a of [[''],['1','n']]){const f=fixture(a);assert.equal(await f.run(),null);assert.ok(f.closed());}});
test('reject invalid and duplicate selections',async()=>{for(const a of [['99'],['1 1']]){const f=fixture(a);await assert.rejects(f.run());assert.ok(f.closed());}});
test('reject noninteractive input',async()=>{await assert.rejects(chooseLanguages({isTTY:false},{isTTY:true}),/Interactive terminal required/);});

test('standard Go has a distinct menu entry from TinyGo',async()=>{
 const winArm=process.platform==='win32'&&process.arch==='arm64';
 const cobol= (['linux','darwin'].includes(process.platform)&&['x64','arm64'].includes(process.arch)) ||
              (process.platform==='win32'&&process.arch==='x64');
 const f=fixture([String(9-(winArm?1:0)-(cobol?0:1)),'y']);
 assert.deepEqual(await f.run(),['--install-languages','go']);
 assert.ok(f.prompts.some(s=>s.includes('standard compiler; independent of TinyGo')));
});

test('Fortran appears on five installer candidate hosts',async()=>{
 const eligible=(process.platform==='win32'&&process.arch==='x64')||(['linux','darwin'].includes(process.platform)&&['x64','arm64'].includes(process.arch));
 const f=fixture(eligible?['10','y']:['']);
 assert.deepEqual(await f.run(),eligible?['--install-languages','fortran']:null);
 assert.equal(f.prompts.some(s=>s.includes('fortran (experimental;')),eligible);
});
