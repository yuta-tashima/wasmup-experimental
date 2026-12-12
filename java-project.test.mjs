import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync,writeFileSync,mkdirSync,mkdtempSync,copyFileSync,existsSync} from 'node:fs';
import {join,resolve,dirname} from 'node:path';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import {readJavaProject,readJavaSource,javaTools} from './java-project.mjs';
import {sandboxToolchain} from './sandbox-toolchain.mjs';
import {runWasiModule} from './runtime.mjs';
const core=process.env.WASMUP_TEST_TOOLCHAIN_ROOT;
const enabled=!!(core&&process.env.WASMUP_JAVA_COMPILER_ROOT&&process.env.WASMUP_JAVA_HOME&&process.env.WASMUP_WASM_AS);
const skip=enabled?false:'set core receipt and explicit Java tool environment';
const cli=resolve('cli.mjs'),args=['--toolchain-root',core||''];
const norm=s=>s.replaceAll('\r\n','\n');
function run(a,env=process.env){return spawnSync(process.execPath,[cli,...a],{encoding:'utf8',timeout:180000,env});}
function built(r){assert.equal(r.status,0,r.stderr);const path=/^Built: (.+)$/m.exec(norm(r.stdout))?.[1];assert.ok(path&&existsSync(path));return path;}
test('Java manifest validation and source name',()=>{
 const d=mkdtempSync(join(tmpdir(),'wasmup-java-manifest-')),p=join(d,'wasmup-java.json');
 writeFileSync(join(d,'Main.java'),'public class Main {}');writeFileSync(join(d,'lib.jar'),'test');
 const good={version:1,name:'hello',sources:['Main.java'],mainClass:'Main',dependencies:['lib.jar']};
 const write=x=>writeFileSync(p,typeof x==='string'?x:JSON.stringify(x));
 write(good);assert.equal(readJavaProject(p).mainClass,'Main');assert.equal(readJavaSource(join(d,'Main.java')).mainClass,'Main');
 for(const bad of [{...good,sources:[]},{...good,sources:['../Main.java']},{...good,sources:['Main.java','Main.java']},{...good,dependencies:['lib.jar','lib.jar']},{...good,mainClass:'../Main'},{...good,dependencies:['https://example.com/a.jar']},{...good,flags:[]},{...good,version:2}]){
  write(bad);assert.throws(()=>readJavaProject(p));
 }
 write('{"version":1,"version":1,"name":"hello","sources":["Main.java"],"mainClass":"Main"}');assert.throws(()=>readJavaProject(p),/Duplicate/);
 assert.throws(()=>javaTools({}),/WASMUP_JAVA_COMPILER_ROOT/);
});
test('Java is opt-in',()=>{assert.equal(run(['run','Hello.java']).status,2);});
test('single-file Java build and run with literal guest args',{skip},()=>{
 const out=built(run([...args,'build','Hello.java']));
 assert.ok(WebAssembly.validate(readFileSync(out)));
 const r=run([...args,'run','Hello.java','--','--flag','日本語']);
 built(r);assert.match(norm(r.stdout),/Hello from Java WASMUP\n--flag\n/);
 const env={...process.env};delete env.WASMUP_JAVA_COMPILER_ROOT;
 assert.equal(run([...args,'build','Hello.java'],env).status,2);
});
test('multi-source package build and run',{skip},()=>{
 const p='examples/project-java/wasmup-java.json';const out=built(run([...args,'build-project',p]));
 const r=run([...args,'run-project',p,'--','日本語']);built(r);assert.match(norm(r.stdout),/Hello from Java 日本語\n/);
 const sel=sandboxToolchain(core),w=join(sel.runtimeRoot,process.platform==='win32'?'wasmtime.exe':'wasmtime');
 const api=runWasiModule({wasmtimePath:w,modulePath:out,args:['API'],expectedModuleSha256:createHash('sha256').update(readFileSync(out)).digest('hex'),controls:{wasiProfile:'restricted',hostTimeoutMs:15000}});
 assert.equal(api.status,0,api.stderr);assert.equal(norm(api.stdout),'Hello from Java API\n');
});
test('real local dependency JAR and source preservation',{skip:!enabled||!process.env.WASMUP_TEST_MINIMAL_JSON_JAR},()=>{
 const d=mkdtempSync(join(tmpdir(),'wasmup-java-jar-')),p=join(d,'wasmup-java.json'),source=join(d,'Main.java');
 const java='import com.eclipsesource.json.Json; public class Main {public static void main(String[] a){System.out.println(Json.value(Integer.parseInt(a[0])).asInt());}}';
 writeFileSync(source,java);copyFileSync(process.env.WASMUP_TEST_MINIMAL_JSON_JAR,join(d,'minimal-json.jar'));
 writeFileSync(p,JSON.stringify({version:1,name:'json',sources:['Main.java'],mainClass:'Main',dependencies:['minimal-json.jar']}));
 const r=run([...args,'run-project',p,'--','-2147483648']);built(r);assert.match(norm(r.stdout),/\n-2147483648\n$/);assert.equal(readFileSync(source,'utf8'),java);
});
test('unsupported Java method fails without Built marker',{skip},()=>{
 const d=mkdtempSync(join(tmpdir(),'wasmup-java-negative-')),p=join(d,'Main.java');
 writeFileSync(p,'public class Main {public static void main(String[] a){System.out.println(System.currentTimeMillis());}}');
 const r=run([...args,'build',p]);assert.equal(r.status,1,r.stderr);assert.doesNotMatch(r.stdout,/Built:/);assert.match(r.stderr,/Experimental Java build failed/);
});

test('guest options cannot grant a preopen; inherited build JVM flags are ignored',{skip},()=>{
 const d=mkdtempSync(join(tmpdir(),'wasmup-java-boundary-')),p=join(d,'Main.java');
 writeFileSync(p,'import java.io.*; public class Main {public static void main(String[] a) throws Exception {System.out.println(a[0]);try{FileInputStream f=new FileInputStream(a[1]);System.out.println(f.read());f.close();}catch(FileNotFoundException e){System.out.println("denied");}}}');
 const target=join(d,'private-fixture.txt');writeFileSync(target,'X');
 const r=run([...args,'run',p,'--','--dir=.',target],{...process.env,JAVA_TOOL_OPTIONS:'-not-a-valid-option',JDK_JAVA_OPTIONS:'-not-a-valid-option'});
 built(r);assert.match(norm(r.stdout),/\n--dir=\.\ndenied\n$/);assert.equal(readFileSync(target,'utf8'),'X');
});
