export function fortranInstallerHost(platform=process.platform,arch=process.arch){
 return platform==='win32'&&arch==='x64'||['linux','darwin'].includes(platform)&&['x64','arm64'].includes(arch);
}
export function jcoInstallerHost(platform=process.platform,arch=process.arch){
 return ['win32','linux','darwin'].includes(platform)&&['x64','arm64'].includes(arch);
}
export function languagePlan(args,platform=process.platform,arch=process.arch){
 const allowed=['c','cpp','rust','tinygo','zig','assemblyscript','python','cobol','go','fortran','javascript','typescript','lua'];
 const [mode,...raw]=args;
 const at=raw.indexOf('--npm-cli');
 const names=at<0?raw:raw.slice(0,at);
 const npm=at<0?[]:raw.slice(at);
 if(!names.length||names.some(n=>!allowed.includes(n))||new Set(names).size!==names.length) throw Error('Select unique languages: '+allowed.join(', '));
 const npmLanguages=['assemblyscript','javascript','typescript'];
 const needsNpm=names.some(n=>npmLanguages.includes(n));
 if(npm.length&&(npm.length!==2||!needsNpm))throw Error('Invalid --npm-cli option');
 if(needsNpm&&!npm.length)throw Error('AssemblyScript, JavaScript and TypeScript require --npm-cli <absolute path>');
 if(names.some(n=>['javascript','typescript'].includes(n))&&!jcoInstallerHost(platform,arch))throw Error('No native Jco installer candidate for this host');
 if(names.includes('cobol')&&(!(['linux','darwin'].includes(platform)&&['x64','arm64'].includes(arch)||platform==='win32'&&arch==='x64')))throw Error('COBOL requires Windows x64 or Linux/macOS x64/ARM64');
 if(names.includes('tinygo')&&platform==='win32'&&arch==='arm64')throw Error('Native TinyGo unavailable on Windows ARM64');
 if(names.includes('fortran')&&!fortranInstallerHost(platform,arch))throw Error('No native Fortran installer for this host');
 if(names.includes('lua')&&!jcoInstallerHost(platform,arch))throw Error('No native Lua installer candidate for this host');
 const steps=[];
 if(names.includes('c')||names.includes('cpp'))steps.push(['--install-c-cpp']);
 let jco=false;
 for(const n of names)if(n!=='c'&&n!=='cpp'){
  if(['javascript','typescript'].includes(n)){if(jco)continue;jco=true;}
  steps.push(['--install-language',n,...(npmLanguages.includes(n)?npm:[])]);
 }
 return steps;
}
