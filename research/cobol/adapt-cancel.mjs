import fs from 'node:fs';
const [input, output] = process.argv.slice(2);
if (!input || !output || input === output) throw Error('distinct input/output required');
let source = fs.readFileSync(input, 'utf8');
let count = 0;
source = source.replace(/^(static void (\w+)_module_init \(cob_module \*module\)\s*\{[\s\S]*?module->module_cancel\.funcptr = \(void \*\(\*\)\(\)\)(\w+);)/gm, (block, whole, name, target) => {
 const decl = [...source.matchAll(new RegExp('^static int\\s+' + target + '\\s*\\(([^;\\n]*)\\);', 'gm'))];
 if (decl.length !== 1) throw Error('ambiguous declaration: ' + target);
 const params = decl[0][1].split(',').map(x => x.trim());
 if (params[0] !== 'const int' || params.slice(1).some(x => !/^cob_u8_t\s*\*$/.test(x))) throw Error('unsupported signature: ' + decl[0][1]);
 const adapter = target + 'wasm_cancel_adapter';
 count++;
 return 'static int ' + adapter + '(const int entry) { return ' + target + '(entry' + params.slice(1).map(() => ', NULL').join('') + '); }\n' + block.replace('())' + target + ';', '())' + adapter + ';');
});
if (!count || (source.match(/module_cancel\.funcptr = \(void \*\(\*\)\(\)\)\w+;/g)||[]).length !== count) throw Error('unhandled callbacks');
if(process.env.WASMUP_TYPED_CALLS==="1"){
const callPattern=/cob_unifunc\.funcvoid = cob_call_field \(([^;\n]*)\);([\s\S]*?)\(\(int \(\*\)\(([^)]*)\)\)cob_unifunc\.funcint\)/g;
let checked=0;
source=source.replace(callPattern,(whole,args,between,types)=>{
 if(between.includes('cob_call_field')) throw Error('ambiguous call site');
 const sig=types.trim()==='void'?'':types.split(',').map(t=>{t=t.trim();if(t==='void *')return 'p';if(/^cob_[su]64_t$/.test(t))return 'l';throw Error('unsupported call type '+t)}).join('');
 checked++;
 return 'cob_unifunc.funcvoid = wasmup_call_field_typed ('+args+', "'+sig+'");'+between+'((int (*)('+types+'))cob_unifunc.funcint)';
});
if(checked) source='extern void *wasmup_call_field_typed(const cob_field *, const struct cob_call_struct *, unsigned int, int, const char *);\n'+source;
if(checked) {const declaration=source.slice(0,source.indexOf('\n'));source=source.slice(source.indexOf('\n')+1);const marker=/^#include [^\n]*libcob\.h[^\n]*$/m;if(!marker.test(source))throw Error('missing libcob include');source=source.replace(marker,m=>m+'\n'+declaration);}

}
fs.writeFileSync(output, source);
console.log('adapted=' + count);