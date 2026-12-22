// Run on the Mac before switching the installed app. No account or project access.
import {mkdtempSync,rmSync,writeFileSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
const dir=process.argv[2]?resolve(process.argv[2],'Resources'):import.meta.dirname;
const {evaluate}=await import(pathToFileURL(join(dir,'evaluate.mjs')));
const temp=mkdtempSync(join(tmpdir(),'hq-precheck-'));
try{
 await import(pathToFileURL(join(dir,'loops.mjs')));
 await import(pathToFileURL(join(dir,'operations.mjs')));
 const {generate}=await import(pathToFileURL(join(dir,'generated.mjs')));
 assert.equal(generate('export function distinct(a:number[]){return a.filter((n,i)=>a.indexOf(n)===i)}').count,97);
 const files=['receipt.mjs'], spec={files,checks:{mode:'receipt',fn:'receipt'}};
 const bad=readFileSync(join(dir,'receipt.fixture.txt'),'utf8');
 for(const expected of [630,0]){
  writeFileSync(join(temp,files[0]),expected?bad:bad.replace('received >= ordered','received > ordered'));
  const result=evaluate(temp,{files},spec);
  assert.equal(result.count,42917);assert.equal(result.failed,expected);
 }
 const {parse}=await import(pathToFileURL(join(dir,'handoff.mjs')));
 const {route}=await import(pathToFileURL(join(dir,'plan.mjs')));
 const {spawnSync}=await import('node:child_process');
 const run=spawnSync(process.argv[2]?resolve(dir,'../MacOS/hq-engine'):join(dir,'hq-engine'),['async'],{input:'Promise.resolve(42).then(x=>globalThis.hqOutput=String(x))',encoding:'utf8',timeout:5000});
 assert.equal(run.stdout.trim(),'42');
 const plan=parse({id:'da6569aa-a72c-4d61-8a7b-8066f8f00db7',provider:'claude',component:'technology:agents',instructions:'HQ V4: batch\nGoal: Check routing\nFiles: x.ts\nChecks: static\n---\nFiles: y.ts\nChecks: static'});
 assert.deepEqual(route(plan,{v3:{},enabled:['claude','codex'],receipts:{claude:{status:'Passed'},codex:{status:'Passed'}}}).map(x=>x.builder),['claude','codex']);
 console.log('HQ V4 routing and engine self-check passed. 630 failures reproduced, then all 42,917 cases passed.');
}finally{rmSync(temp,{recursive:true,force:true})}
const {compile,overlap}=await import(pathToFileURL(join(dir,'objective.mjs')));
const objective=compile(readFileSync(join(dir,'drill.txt'),'utf8'),'a'.repeat(40));
assert.deepEqual(objective.groups.map(g=>g.component),['module:inventory','module:purchase']);
assert.deepEqual(objective.groups.flatMap(g=>g.tasks.map(t=>t.builder)),['claude','codex','claude']);
assert.equal(overlap([{provider:'claude',spawned:100,exited:240},{provider:'codex',spawned:190,exited:300}]),50);
console.log('HQ V5 objective preflight passed. Two components, three tasks, six initial launches. No agents started.');
const {sources,recordReview,hash}=await import(pathToFileURL(join(dir,'review.mjs')));
const {recovery}=await import(pathToFileURL(join(dir,'recovery.mjs')));
assert.equal(typeof recovery,'function');
const scratch=mkdtempSync(join(tmpdir(),'hq-review-precheck-'));
try{
 const name='one.ts',body='export const value=1\n';
 writeFileSync(join(scratch,name),body);
 assert.equal(sources(scratch,[name])[0].content,body);
 const draft={sha256:hash(body),files:[name]};
 const raw=JSON.stringify({sha256:draft.sha256,verdict:'pass',summary:'Synthetic check.',findings:[]});
 assert.equal(recordReview(scratch,draft,'mock',raw).verdict,'pass');
 assert.throws(()=>recordReview(scratch,draft,'mock','bad json'),/malformed JSON/);
 assert.equal(JSON.parse(readFileSync(join(scratch,'review-response.json'),'utf8')).valid,false);
 console.log('HQ 6.1.0 context and review diagnostics passed. No provider calls.');
}finally{rmSync(scratch,{recursive:true,force:true})}
const media=mkdtempSync(join(tmpdir(),'hq-gallery-'));
try{
 const {mkdirSync}=await import('node:fs');
 const {galleryPath}=await import(pathToFileURL(join(dir,'gallery.mjs')));
 const files=[galleryPath],checks={mode:'gallery'};
 mkdirSync(join(media,'lib/server'),{recursive:true});
 for(const delay of [false,true]){
  const query=t=>delay?'Promise.resolve().then(()=>captureDB().from("'+t+'"))':'captureDB().from("'+t+'")';
  const body='export async function legacyMediaForAuthorizedProducts(actor:unknown,ids:string[]){const all=await Promise.allSettled(['+query('product_media')+','+query('media_links')+']);for(const r of all){if(r.status==="rejected")throw r.reason;captureCheck(r.value)}return new Map([[ids[0],[]]])}';
  writeFileSync(join(media,galleryPath),body);
  const result=evaluate(media,{files},{files,checks});
  assert.equal(result.count,16);assert.equal(result.failed,delay?0:7);
 }
 console.log('HQ 5.1 gallery regression reproduced. Corrected fixture passed all 16 cases.');
}finally{rmSync(media,{recursive:true,force:true})}
const {valid,privateText}=await import(pathToFileURL(join(dir,'sync.mjs')));
const {pullRequests}=await import(pathToFileURL(join(dir,'planner.mjs')));
assert.ok(valid('38fcf045-bf82-4262-a2fd-9b727c6f190e'));
assert.equal(valid('../work'),false);
assert.ok(privateText('fixture@example.invalid'));
assert.deepEqual(await pullRequests(async()=>({issues:[{issue_number:1,title:'Test',body:''}]})),[{number:1,title:'Test',text:'test '}]);
console.log('HQ 6.1 private sync and planner checks passed. No live work started.');
const {usageReport}=await import(pathToFileURL(join(dir,'usage.mjs')));
assert.match(usageReport([{}, {usage:{usd:0}}]),/1\/2 starts priced/);
const {targets,compare}=await import(pathToFileURL(join(dir,'performance.mjs')));
assert.equal(targets['inventory-sale'],'lib/inventory/domain.ts');
const probe="export async function GET(){return {ok:true}}\nexport async function POST(){return 1}";
const result=compare('inventory-read',probe,(await import('node:module')).stripTypeScriptTypes(probe,{mode:'transform'}),process.argv[2]?resolve(dir,'../MacOS/hq-engine'):join(dir,'hq-engine'));
assert.equal(result.count,130);assert.equal(result.ok,false);
console.log('HQ 6.1 verified 130 mock requests and blocked a no-op benchmark.');
{
 const {intentOK,policyHash,previewIntent}=await import(pathToFileURL(join(dir,'loop-intent.mjs')));
 const first='1'.repeat(64),intent={
  goalId:'step:sales.select-pieces',goal:'Find the correct variant.',
  prompt:'Check liked products.\nKeep ordering intact.',autonomy:'execute',first,scope:[first]
 };
 const p={base:'a'.repeat(40),components:['module:sales'],starts:2,tasks:1,minutes:45,mode:'draft',repairs:false,intent};
 assert.ok(intentOK(p));
 assert.ok(!intentOK({...p,tasks:2}));
 assert.notEqual(policyHash(p),policyHash({...p,intent:{...intent,prompt:'Another request'}}));
 const preview=previewIntent(intent,[{path:'lib/server/sales-catalogue.ts',check:'sales-liked',reason:'Compare returned products.'}]).join('\n');
 for(const s of [intent.goal,...intent.prompt.split('\n'),'lib/server/sales-catalogue.ts | sales-liked'])assert.ok(preview.includes(s));
 console.log('HQ 9.0 passed goal, prompt and scope checks. No agents started.');
}
