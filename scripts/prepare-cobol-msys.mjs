import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readFileSync,mkdtempSync,writeFileSync,existsSync} from 'node:fs';
import {join,resolve} from 'node:path';
if(process.platform!=='win32'||!['x64','arm64'].includes(process.arch)) throw Error('Windows native host required');
const arm=process.arch==='arm64';
const root=mkdtempSync(join(resolve('.sandbox'),'cobol-msys.'));
const name='msys2-base-x86_64-20261216.tar.zst';
const archive=join(root,name);
const sha='141780c768fa7eaa8c31a50edd48cbcf3190380248423379694d7c0a445dba43';
function run(command,args,env=process.env){
 const r=spawnSync(command,args,{cwd:root,env,stdio:'inherit',shell:false});
 if(r.error||r.status!==0) throw Error(command+' failed: '+(r.error?.message??r.status));
}
run('curl.exe',['--fail','--location','--silent','--show-error','--max-time','180','--output',archive,'https://github.com/msys2/msys2-installer/releases/download/2026-12-16/'+name]);
if(createHash('sha256').update(readFileSync(archive)).digest('hex')!==sha) throw Error('MSYS2 SHA256 mismatch');
run('tar.exe',['-xf',archive,'-C',root]);
const bash=join(root,'msys64','usr','bin','bash.exe');
if(!existsSync(bash)) throw Error('Missing bash');
const env={...process.env,MSYSTEM:arm?'CLANGARM64':'UCRT64',CHERE_INVOKING:'1',LANG:'C'};
run(bash,['-lc','pacman-key --init && pacman-key --populate msys2 && pacman -Sy --needed --noconfirm make m4 bison flex '+(arm?'mingw-w64-clang-aarch64-clang mingw-w64-clang-aarch64-gmp mingw-w64-clang-aarch64-libtool && clang --version':'mingw-w64-ucrt-x86_64-gcc mingw-w64-ucrt-x86_64-gmp && gcc --version')+' && make --version'],env);
writeFileSync(join(root,'receipt.json'),JSON.stringify({schemaVersion:1,host:arm?'windows-arm64':'windows-x64',baseSha256:sha,bash:'msys64/usr/bin/bash.exe'},null,2),{flag:'wx'});
console.log('MSYS_READY '+root);
