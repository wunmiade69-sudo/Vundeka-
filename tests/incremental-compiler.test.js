import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { compileProject } from '../packages/compiler/node.js';

async function write(root,path,source){const target=resolve(root,path);await mkdir(dirname(target),{recursive:true});await writeFile(target,source);return target;}
async function createProject(t){
 const root=await mkdtemp(resolve(tmpdir(),'vundeka-incremental-'));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const entry=await write(root,'src/main.vdk',`import UI from "vundeka/ui"
import { Panel } from "./components/panel.vdk"
app IncrementalDemo { page Home { Panel() } }
`);
 await write(root,'src/components/panel.vdk','export component Panel() { card { text("First version") } }\n');
 return {root,entry};
}
test('incremental compiler reuses unchanged parsed modules across isolated builds',async t=>{
 const {root,entry}=await createProject(t),options={rootDir:root,cacheDirectory:'.vundeka/cache/compiler'};
 const first=await compileProject(entry,options);
 assert.equal(first.success,true,JSON.stringify(first.diagnostics));
 assert.equal(first.incremental.cacheMisses,2);assert.equal(first.incremental.parsedFiles,2);
 const second=await compileProject(entry,options);
 assert.equal(second.success,true,JSON.stringify(second.diagnostics));
 assert.equal(second.incremental.cacheHits,2);assert.equal(second.incremental.cacheMisses,0);
 assert.equal(second.code,first.code);
 await writeFile(resolve(root,'src/components/panel.vdk'),'export component Panel() { card { text("Second version") } }\n');
 const third=await compileProject(entry,options);
 assert.equal(third.success,true,JSON.stringify(third.diagnostics));
 assert.equal(third.incremental.cacheHits,1);assert.equal(third.incremental.cacheMisses,1);
 assert.notEqual(third.code,second.code);assert.match(third.code,/Second version/);
});
test('incremental cache invalidates when parser options change',async t=>{
 const {root,entry}=await createProject(t),cacheDirectory='.vundeka/cache/compiler';
 await compileProject(entry,{rootDir:root,cacheDirectory,maxDiagnostics:20});
 const second=await compileProject(entry,{rootDir:root,cacheDirectory,maxDiagnostics:21});
 assert.equal(second.success,true);assert.equal(second.incremental.cacheHits,0);assert.equal(second.incremental.cacheMisses,2);
});
test('incremental cache refuses paths outside project root',async t=>{
 const {root,entry}=await createProject(t);
 const result=await compileProject(entry,{rootDir:root,cacheDirectory:resolve(root,'..','outside-cache')});
 assert.equal(result.success,false);
 assert.match(result.diagnostics.map(item=>item.message).join(' '),/must be inside the project root/);
});
test('corrupt cache entries are reparsed safely',async t=>{
 const {root,entry}=await createProject(t),options={rootDir:root,cacheDirectory:'.vundeka/cache/compiler'};
 await compileProject(entry,options);
 const cacheRoot=resolve(root,'.vundeka/cache/compiler'),entries=(await readdir(cacheRoot)).filter(name=>!name.startsWith('program-')&&!name.startsWith('module-codegen-'));
 assert.equal(entries.length,2);await writeFile(resolve(cacheRoot,entries[0]),'{invalid JSON');
 const result=await compileProject(entry,options);
 assert.equal(result.success,true);assert.equal(result.incremental.cacheMisses,1);assert.equal(result.incremental.cacheHits,1);
 assert.match(await readFile(resolve(cacheRoot,entries[0]),'utf8'),/vundeka-parser-cache/);
});


test('incremental compiler reuses successful whole-program analysis and code generation for an unchanged graph',async t=>{
 const {root,entry}=await createProject(t),options={rootDir:root,cacheDirectory:'.vundeka/cache/compiler'};
 const first=await compileProject(entry,options);
 assert.equal(first.success,true,JSON.stringify(first.diagnostics));
 assert.equal(first.incremental.programCacheHits,0);
 assert.equal(first.incremental.programCacheMisses,1);
 const second=await compileProject(entry,options);
 assert.equal(second.success,true,JSON.stringify(second.diagnostics));
 assert.equal(second.incremental.programCacheHits,1);
 assert.equal(second.incremental.programCacheMisses,0);
 assert.equal(second.code,first.code);
});

test('incremental program cache invalidates when any transitive module changes',async t=>{
 const {root,entry}=await createProject(t),options={rootDir:root,cacheDirectory:'.vundeka/cache/compiler'};
 const first=await compileProject(entry,options);
 await writeFile(resolve(root,'src/components/panel.vdk'),'export component Panel() { card { text("Changed dependency") } }' + String.fromCharCode(10));
 const second=await compileProject(entry,options);
 assert.equal(second.success,true,JSON.stringify(second.diagnostics));
 assert.equal(second.incremental.programCacheHits,0);
 assert.equal(second.incremental.programCacheMisses,1);
 assert.notEqual(second.code,first.code);
 assert.match(second.code,/Changed dependency/);
});

test('incremental program cache invalidates when code-generation options change',async t=>{
 const {root,entry}=await createProject(t),cacheDirectory='.vundeka/cache/compiler';
 await compileProject(entry,{rootDir:root,cacheDirectory,compiler:{runtimeTarget:'frontend'}});
 const second=await compileProject(entry,{rootDir:root,cacheDirectory,compiler:{runtimeTarget:'legacy'}});
 assert.equal(second.success,true,JSON.stringify(second.diagnostics));
 assert.equal(second.incremental.programCacheHits,0);
 assert.equal(second.incremental.programCacheMisses,1);
});

test('per-module code generation cache is reused and clean-build equivalent', async t => {
 const {root,entry}=await createProject(t), options={rootDir:root,cacheDirectory:'.vundeka/cache/compiler'};
 const first=await compileProject(entry,options); assert.equal(first.success,true,JSON.stringify(first.diagnostics)); assert.equal(first.incremental.moduleCodegenMisses,1);
 const second=await compileProject(entry,options); assert.equal(second.incremental.moduleCodegenHits,1); assert.equal(second.code,first.code);
 await writeFile(resolve(root,'src/components/panel.vdk'),'export component Panel() { card { text("Edited") } }' + String.fromCharCode(10));
 const incremental=await compileProject(entry,options); assert.equal(incremental.success,true,JSON.stringify(incremental.diagnostics)); assert.equal(incremental.incremental.moduleCodegenMisses,1);
 const cleanRoot=await mkdtemp(resolve(tmpdir(),'vundeka-clean-')); t.after(()=>rm(cleanRoot,{recursive:true,force:true}));
 const cleanEntry=await write(cleanRoot,'src/main.vdk',await readFile(entry,'utf8')); await write(cleanRoot,'src/components/panel.vdk',await readFile(resolve(root,'src/components/panel.vdk'),'utf8'));
 const clean=await compileProject(cleanEntry,{rootDir:cleanRoot}); assert.equal(clean.success,true,JSON.stringify(clean.diagnostics)); assert.equal(incremental.code,clean.code);
});

test('dependency fingerprint invalidates a changed module and its dependants', async t => {
 const root=await mkdtemp(resolve(tmpdir(),'vundeka-deps-')); t.after(()=>rm(root,{recursive:true,force:true}));
 const entry=await write(root,'src/main.vdk','import UI from "vundeka/ui"' + String.fromCharCode(10) + 'import { Panel } from "./components/panel.vdk"' + String.fromCharCode(10) + 'app IncrementalDemo { page Home { Panel() } }');
 await write(root,'src/components/panel.vdk','import { label } from "./label.vdk"' + String.fromCharCode(10) + 'export component Panel() { text(label()) }');
 await write(root,'src/components/label.vdk','export function label() { return "Original" }');
 const options={rootDir:root,cacheDirectory:'.vundeka/cache/compiler'}; const first=await compileProject(entry,options); assert.equal(first.success,true,JSON.stringify(first.diagnostics));
 await writeFile(resolve(root,'src/components/label.vdk'),'export function label() { return "Updated" }');
 const next=await compileProject(entry,options); assert.equal(next.success,true,JSON.stringify(next.diagnostics)); assert.equal(next.incremental.moduleCodegenMisses,2); assert.match(next.code,/Updated/);
 const cleanRoot=await mkdtemp(resolve(tmpdir(),'vundeka-deps-clean-')); t.after(()=>rm(cleanRoot,{recursive:true,force:true}));
 const cleanEntry=await write(cleanRoot,'src/main.vdk',await readFile(entry,'utf8')); await write(cleanRoot,'src/components/panel.vdk',await readFile(resolve(root,'src/components/panel.vdk'),'utf8')); await write(cleanRoot,'src/components/label.vdk',await readFile(resolve(root,'src/components/label.vdk'),'utf8'));
 const clean=await compileProject(cleanEntry,{rootDir:cleanRoot}); assert.equal(clean.success,true,JSON.stringify(clean.diagnostics)); assert.equal(next.code,clean.code);
});