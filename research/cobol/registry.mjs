import fs from 'node:fs';
const [runtime,...modules]=process.argv.slice(2);
const entries=new Map();
for(const file of modules){
 const source=fs.readFileSync(file,'utf8');
 for(const m of source.matchAll(/^COB_EXT_EXPORT int\s+(\w+)\s*\(([^;\n]*)\);/gm)){
  if(!/^(void|(?:cob_u8_t\s*\*|cob_s64_t)(\s*,\s*(?:cob_u8_t\s*\*|cob_s64_t))*)$/.test(m[2].trim())) throw Error('unsupported ABI '+m[0]);
  if(entries.has(m[1])) throw Error('duplicate '+m[1]);
  entries.set(m[1],m[2]);
 }
}
// Empty registry is valid for a standalone executable.
let source=fs.readFileSync(runtime,'utf8');
const marker='/* Search the main program */';
if(source.split(marker).length!==2) throw Error('unexpected runtime');
const code=[...entries].map(([n])=>'if (!dirent && module_type == COB_MODULE_TYPE_PROGRAM && !strcmp(call_entry_buff, "'+n+'")) { insert(name, (void *)'+n+', NULL, NULL, NULL, 1); resolve_error = NULL; return (void *)'+n+'; }').join('\n');
source=source.replace(marker,code+'\n'+marker);
const anchor='static void *\ncob_resolve_internal';
if(source.split(anchor).length!==2) throw Error('missing resolver anchor');
source=source.replace(anchor,[...entries].map(([n,p])=>'extern int '+n+'('+p+');').join('\n')+'\n'+anchor);
const fieldAnchor='void *\ncob_call_field (';
if(source.split(fieldAnchor).length!==2) throw Error('unexpected field resolver');
source=source.replace(fieldAnchor,'static void *\nwasmup_call_field_raw (');
const guard=[...entries].map(([n,p])=>'if (result == (void *)'+n+' && cobglobptr->cob_call_params != '+(p.trim()==='void'?0:p.split(',').length)+') { cob_runtime_error("WASMUP CALL argument count mismatch: '+n+'"); if (errind) cob_stop_run(1); cob_set_exception(COB_EC_PROGRAM_NOT_FOUND); return NULL; }').join('\n');
source+='\nvoid *cob_call_field(const cob_field *f, const struct cob_call_struct *cs, const unsigned int errind, const int fold_case) {\nvoid *result = wasmup_call_field_raw(f, cs, errind, fold_case);\n'+guard+'\nreturn result;\n}\n';
const typeGuard=[...entries].map(([n,p])=>'if (result == (void *)'+n+' && strcmp(signature, "'+(p.trim()==='void'?'':p.split(',').map(t=>t.includes('*')?'p':'l').join(''))+'")) { cob_runtime_error("WASMUP CALL signature mismatch: '+n+'"); if (errind) cob_stop_run(1); cob_set_exception(COB_EC_PROGRAM_NOT_FOUND); return NULL; }').join('\n');
source+='\nvoid *wasmup_call_field_typed(const cob_field *f, const struct cob_call_struct *cs, const unsigned int errind, const int fold_case, const char *signature) {\nvoid *result = cob_call_field(f, cs, errind, fold_case);\n'+typeGuard+'\nreturn result;\n}\n';

source = '/* WASMUP changes (2026-12-20): adapt CANCEL callbacks for WASI; add static module lookup and argument signature guards. The original GnuCOBOL call.c copyright and LGPL-3.0-or-later notice are retained below. */\n' + source;
fs.writeFileSync(runtime,source);
console.log('registered='+[...entries.keys()].join(','));