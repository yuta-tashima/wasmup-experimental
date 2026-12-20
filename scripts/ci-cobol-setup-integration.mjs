import {spawnSync} from 'node:child_process';
import {readdirSync,readFileSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {sandboxToolchain} from '../sandbox-toolchain.mjs';
const win=process.platform==='win32';
if(process.platform+'-'+process.arch!==process.env.EXPECTED_HOST)throw Error('Host mismatch');
function run(args,env=process.env){
 const r=spawnSync(process.execPath,args,{stdio:'inherit',env});
 if(r.error||r.status!==0)throw Error('Failed '+args.join(' '));
}
// GitHub's Windows runner is elevated. Exercise the documented explicit C/C++
// installer, then the verified-receipt reuse path. Do not relax Easy Setup's
// standard-user preflight or claim a fresh Windows Easy Setup qualification.
if(win){
 console.log('CI_WINDOWS_EXPLICIT_COMMON_INSTALL (verified receipt reuse, not fresh Easy Setup)');
 const r=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-File','install.ps1','-Install'],{stdio:'inherit'});
 if(r.error||r.status!==0)throw Error('Windows explicit common installer failed: '+(r.error?.message??r.status));
}
run(['setup.mjs','--install-languages','cobol']);
const dirs=readdirSync('.sandbox').filter(n=>n.startsWith('cobol-install.'));
if(dirs.length!==1)throw Error('Expected one installation');
const work=resolve('.sandbox',dirs[0]),file=join(work,'selection-common.json');
const receipt=JSON.parse(readFileSync(file,'utf8'));
run(['setup.mjs','--with','cobol',file,'run','research/cobol/dynamic-arg-main.cob','research/cobol/dynamic-arg-sub.cob']);
const common=sandboxToolchain(resolve(work,receipt.common),{requireCpp:true});
run(['--test','cobol-experimental.test.mjs','cobol-sandbox.test.mjs','language-selection.test.mjs','language-menu.test.mjs'],{...process.env,WASMUP_COBOL_WORK:work,WASMUP_COBOL_BASH:win?resolve(work,receipt.bash):'/bin/bash',WASMUP_COBOL_SDK:common.sdkRoot,WASMUP_COBOL_RUNTIME:join(common.runtimeRoot,win?'wasmtime.exe':'wasmtime')});
console.log('COBOL_SETUP_INTEGRATION_PASS');