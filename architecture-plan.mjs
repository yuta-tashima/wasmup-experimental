import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
const inventory=JSON.parse(readFileSync(new URL('./scripts/architecture-expansion-pins.json',import.meta.url),'utf8'));
export function architecturePlan(host, data=inventory){
  if(data.schemaVersion!==1 || data.status!=='asset-inventory-only')throw new Error('Invalid expansion inventory');
  if(!Object.hasOwn(data.hosts,host))throw new Error('Unknown expansion host');
  const entry=data.hosts[host];
  if(entry.qualification!=='not-tested')throw new Error('Inventory does not qualify hosts');
  for(const key of ['sdk','wasmtime','rustup','tinygo','go','binaryen']){
    const a=entry.assets[key];
    if(a===null && key==='tinygo' && host==='win32/arm64')continue;
    if(!a || !/^[0-9a-f]{64}$/.test(a.sha256) || !/^[A-Za-z0-9._-]+$/.test(a.archive))throw new Error('Invalid asset: '+key);
    const u=new URL(a.url);
    if(u.protocol!=='https:' || !['github.com','go.dev','static.rust-lang.org'].includes(u.hostname) || u.username || u.password || u.port || !u.pathname.endsWith('/'+a.archive))throw new Error('Invalid source: '+key);
  }
  return {host,...structuredClone(entry),readOnly:true,installSupported:false};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{
    const args=process.argv.slice(2);
    if(args.length!==1)throw new Error('Usage: node architecture-plan.mjs <linux/arm64|darwin/x64|win32/arm64>');
    console.log(JSON.stringify(architecturePlan(args[0]),null,2));
  }catch(e){console.error(e.message);process.exitCode=2;}
}
