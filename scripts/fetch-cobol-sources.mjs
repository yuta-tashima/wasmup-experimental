import {createHash} from 'node:crypto';
import {readFileSync,mkdtempSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {spawnSync} from 'node:child_process';
const assets=[
 ['gnucobol','3.2','3bb48af46ced4779facf41fdc2ee60e4ccb86eaa99d010b36685315df39c2ee2'],
 ['gmp','6.3.0','a3c2b80201b89e68616f4ad30bc66aee4927c3ce50e33929ca819d5c43538898'],
 ['libtool','2.6.2','2ef1067c16c97db930fd740cc9bc3d3ba9a583804ae5ac42cc3e8719e49e191e']
];
const dest=mkdtempSync(join(resolve('.sandbox'),'cobol-source-cache.'));
for(const [name,version,sha] of assets){
 const file=name+'-'+version+'.tar.xz', path=join(dest,file);
 const url='https://ftp.gnu.org/gnu/'+name+'/'+file;
 const r=spawnSync(process.platform==='win32'?'curl.exe':'curl',['--fail','--location','--silent','--show-error','--max-time','120','--output',path,url],{stdio:'inherit',shell:false});
 if(r.error||r.status!==0) throw Error('Download failed: '+file);
 if(createHash('sha256').update(readFileSync(path)).digest('hex')!==sha) throw Error('SHA256 mismatch: '+file);
 console.log(file+' VERIFIED');
}
writeFileSync(join(dest,'receipt.json'),JSON.stringify({schemaVersion:1,assets},null,2),{flag:'wx'});
console.log('SOURCE_CACHE_READY '+dest);
