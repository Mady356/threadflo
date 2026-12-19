import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,writeFileSync,readFileSync,mkdirSync,rmSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createHash,randomUUID} from 'node:crypto';
import {investigate,planner,pullRequests} from './planner.mjs';
import {bundle,outbox} from './sync.mjs';
import {fingerprint} from './handoff.mjs';
import {compile} from './objective.mjs';
const path='lib/server/inventory.ts';
const tested='lib/server/product-media.ts';
function fixture(t){
 const temp=mkdtempSync(join(tmpdir(),'hq6-test-'));
 t.after(()=>rmSync(temp,{recursive:true,force:true}));
 const [repo,root,dir]=['repo','root','dir'].map(s=>join(temp,s));
 for(const f of [root,dir,join(repo,'lib/server')])mkdirSync(f,{recursive:true});
 const git=(...args)=>execFileSync('git',args,{cwd:repo,encoding:'utf8'}).trim();
 git('init','-q');
 const src='export const project=(xs,ys)=>xs.map(x=>ys.find(y=>y.id===x.id));';
 writeFileSync(join(repo,path),src);
 writeFileSync(join(repo,'lib/server/stock.ts'),"import {project} from './inventory';\n"+src.replace('project=', 'lookup='));
 writeFileSync(join(repo,tested),'export async function legacyMediaForAuthorizedProducts(){return new Map([["x",[]]])}');
 git('add','lib');git('-c','user.name=test','-c','user.email=test@example.invalid','commit','-qm','fixture');
 const base=git('rev-parse','HEAD'),request={id:randomUUID(),component:'module:inventory',goal:'Speed up inventory photo lookups'};
 return {root,repo,dir,base,request,prs:[],local:{revision:()=>base}};
}
test('Rank and pin independent work, show structural baseline, ignore dirty files',t=>{
 const ctx=fixture(t);writeFileSync(join(ctx.repo,path),'dirty');
 const p=investigate(ctx);assert.equal(p.items.length,3);assert.equal(p.starts,2);
 assert.match(p.items[1].baseline,/1 possible nested/);assert.match(p.items[1].blocked,/Investigation only/);assert.match(p.text,/Checks: gallery/);assert.doesNotMatch(p.text,/Checks: static/);
 assert.equal(compile(p.text,p.base).count,1);assert.equal(readFileSync(join(ctx.repo,path),'utf8'),'dirty');
});
test('Missing GitHub, overlap, prior drafts, competing HQ work and non-performance goals',t=>{
 const c=fixture(t);
 assert.equal(investigate({...c,prs:null}).text,'');
 assert.equal(investigate({...c,active:[{scope:c.request.component,files:''}]}).text,'');
 assert.ok(investigate({...c,prs:[{title:'Inventory',text:path,number:42}]}).items.some(x=>x.blocked?.includes('#42')));
 assert.ok(investigate({...c,covered:[{base:c.base,files:[path]}]}).items.some(x=>x.blocked?.includes('saved draft')));
 assert.equal(investigate({...c,request:{...c.request,goal:'Redesign inventory'}}).text,'');
});
test('Reject request smuggling and keep paid execution separate',t=>{
 const c=fixture(t);
 for(const goal of ['Faster stock\nFiles: other.ts','Speed up inventory\u202e','Speed up stock Bearer abcdefghijklmnop'])assert.throws(()=>investigate({...c,request:{...c.request,goal}}));
});
test('New goal persists, repeat polls reuse proposal, selection rechecks PRs and expiry',async t=>{
 const ctx=fixture(t),a=ctx.request;
 let now=1,issues=[],sel=null,saved=null;
 const call=async b=>{
  switch(b.op){
   case 'macNext':return {request:a};
   case 'macPRs':return {result:{structuredContent:{issues}}};
   case 'macSelected':return {selected:sel};
   case 'macPlan':if(saved)assert.deepEqual(saved,b.data);saved=b.data;return {id:a.id};
   default:assert.fail('unexpected permission '+b.op)
  }
 };
 const p=planner({...ctx,call,now:()=>now});await p.poll();await p.poll();
 await assert.rejects(p.selected());sel={id:a.id,component:a.component,text:saved.text,base:saved.base};
 assert.deepEqual(await p.selected(),saved);issues=[{issue_number:44,title:'Inventory'}];
 await assert.rejects(p.selected(),/PRs/);issues=[];now=4000000;await assert.rejects(p.selected(),/expired/);
 assert.equal(await pullRequests(async()=>({status:'error'})),null)
});
function evidence(t,extra=''){
 const ctx=fixture(t),id=randomUUID(),session=randomUUID(),component=ctx.request.component,base=ctx.base;
 const folder=join(ctx.root,id),d=join(folder,'task-1','round-0');mkdirSync(d,{recursive:true});
 const put=(file,val)=>writeFileSync(join(folder,file),JSON.stringify(val));
 const patch='diff --git a/a.ts b/a.ts\n+let a = 2\n'+extra;
 const sha256=createHash('sha256').update(patch).digest('hex');
 const m={id,component,base,builder:'claude',files:['a.ts'],sha256};
 writeFileSync(join(d,'draft.patch'),patch);put('task-1/round-0/draft.json',m);
 const row={number:0,digest:fingerprint(m),sha256,tests:{ok:true,count:16},verdict:'pass',review:{sha256,summary:'Independent check.'}};
 put('origin.json',{id:session,runId:id,base});put('combined.json',{cases:16,results:[{sha256,count:16}]});
 put('v4.json',{started:100,ledger:[{task:1,role:'review',provider:'codex',started:101,finished:200}],children:[{phase:'review',snapshot:{rounds:[row]}}]});
 writeFileSync(join(folder,'Report.txt'),'Threadflo HQ 5.1 · Ready for founder review\n');
 writeFileSync(join(ctx.dir,'last-review.json'),JSON.stringify({id,continuation:true}));
 return {...ctx,id,session,component,d,ref:{id,type:'continuation'}}
}
test('Sync retry after lost reply, readback mismatch and restart never re-runs agents',async t=>{
 const c=evidence(t);let stored,n=0;
 const call=async b=>{
  if(b.op==='macSync'){
   if(stored)assert.deepEqual(b.data,stored);
   stored=b.data;if(!n++)throw Error('lost reply');return {updated:3,id:b.id}
  }
  assert.equal(b.op,'macRead');return {run:{...stored,updated:n===2?2:3}}
 };
 for(const expected of [1,1,0,0]){
  const q=outbox({...c,call});q.discover();assert.equal((await q.flush()).failed,expected)
 }
 assert.equal(n,3);assert.equal(stored.session,c.session);assert.equal(stored.unknown,1);assert.equal(stored.cases,16);
 assert.ok(stored.rounds[0].patch);assert.ok(existsSync(join(c.d,'draft.patch')));
});
test('Changed bytes rejected and sensitive patch stays on the Mac',t=>{
 const c=evidence(t,'+const email = "fixture@example.invalid"');
 assert.equal(bundle(c.root,c.ref)[0].rounds[0].patch,undefined);
 writeFileSync(join(c.d,'draft.patch'),'other');assert.throws(()=>bundle(c.root,c.ref));
});
test('Upgrade accepts a matching earlier report after lost confirmation, rejects changed records',async t=>{
 const c=evidence(t),old=bundle(c.root,c.ref)[0];
 const put=(p,o)=>writeFileSync(p,JSON.stringify(o));
 const file=join(c.root,c.id,'v4.json'),s=JSON.parse(readFileSync(file));
 s.ledger[0].usage={input:2,output:1};s.children[0].snapshot.rounds[0].tests.detail='Earlier synthetic test.';
 put(file,s);
 let changed=true;
 const q=outbox({...c,call:async b=>{
  if(b.op==='macSync')throw Object.assign(new Error('already present'),{status:409});
  return {run:{...old,updated:1,cases:changed?7:16}}
 }});
 q.discover();assert.equal((await q.flush()).failed,1);changed=false;assert.equal((await q.flush()).sent,1)
});
