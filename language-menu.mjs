import {createInterface} from 'node:readline/promises';
import {isAbsolute} from 'node:path';
import {fortranInstallerHost,jcoInstallerHost} from './language-selection.mjs';
export async function chooseLanguages(input=process.stdin,output=process.stdout,interfaceFactory=createInterface){
 if(!input.isTTY||!output.isTTY)throw Error('Interactive terminal required; use --install-languages instead');
 const options=['c','cpp','rust','tinygo','zig','assemblyscript','python','cobol','go','fortran','javascript','typescript','lua'].filter(n=>!(n==='cobol'&&(!(['linux','darwin'].includes(process.platform)&&['x64','arm64'].includes(process.arch)||process.platform==='win32'&&process.arch==='x64')))&&!(n==='tinygo'&&process.platform==='win32'&&process.arch==='arm64')&&!(n==='fortran'&&!fortranInstallerHost())&&!(n==='lua'&&!jcoInstallerHost())&&!(['javascript','typescript'].includes(n)&&!jcoInstallerHost()));
 const rl=interfaceFactory({input,output});
 try{
  output.write('Select languages (space-separated numbers; Enter cancels):\n');
  options.forEach((n,i)=>output.write((i+1)+'. '+n+(n==='cobol'?' (experimental; local source build, time depends on host)':n==='go'?' (standard compiler; independent of TinyGo)':n==='lua'?' (experimental; embedded upstream Lua runtime)':n==='fortran'?' (experimental; standalone single-file compiler)':['javascript','typescript'].includes(n)?' (experimental; shared Jco installer; host qualification pending)':'')+'\n'));
  const answer=(await rl.question('Languages: ')).trim();
  if(!answer)return null;
  const tokens=answer.split(/\s+/);
  if(tokens.some(n=>!/^[1-9]\d*$/.test(n)||Number(n)>options.length))throw Error('Invalid language number');
  const names=tokens.map(n=>options[Number(n)-1]);
  if(new Set(names).size!==names.length)throw Error('Duplicate language');
  const extra=[];
  if(names.some(n=>['assemblyscript','javascript','typescript'].includes(n))){
   const p=(await rl.question('Absolute npm-cli.js path: ')).trim();
   if(!isAbsolute(p))throw Error('Absolute npm-cli.js path required');
   extra.push('--npm-cli',p);
  }
  if((await rl.question('Install '+names.join(', ')+'? [y/N] ')).trim().toLowerCase()!=='y')return null;
  return ['--install-languages',...names,...extra];
 }finally{rl.close();}
}
