import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,readFileSync,writeFileSync,rmSync,existsSync,statSync,symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {inspect,recovery} from './recovery.mjs';
import {recordReview,hash,sources} from './review.mjs';
import {write,fingerprint} from './handoff.mjs';
import {verdict} from './contract.mjs';
import {batch} from './batch.mjs';
import {parse} from './handoff.mjs';
function temp(t){
 const p=mkdtempSync(join(tmpdir(),'HQ saved review '));
 t.after(()=>rmSync(p,{recursive:true,force:true}));return p;
}
const read=p=>JSON.parse(readFileSync(p,'utf8'));
const response=sha256=>JSON.stringify({sha256,verdict:'pass',summary:'Checked the patch.',findings:[]});
const m={sha256:'a'.repeat(64),files:['a.ts']};
test('source selection identifies new paths and includes only allowed text',t=>{
 const root=temp(t);
 writeFileSync(join(root,'a.ts'),'export const a=1');writeFileSync(join(root,'ignored'),'unrelated');
 const context=sources(root,['a.ts','new/b.ts']);
 assert.deepEqual(context,[{exists:true,path:'a.ts',content:'export const a=1',sha256:hash('export const a=1')},{path:'new/b.ts',exists:false}]);
});
test('context stops on link, secret, hidden, oversized and binary files',t=>{
 const root=temp(t);
 symlinkSync(root,join(root,'alias'));
 for(const p of ['../f','alias/test','.env','.x/test','/tmp/data'])assert.throws(()=>sources(root,[p]));
 for(const data of ['a\0b','API_KEY="not-a-real-credential"','x'.repeat(200000)]){
  writeFileSync(join(root,'a.ts'),data);assert.throws(()=>sources(root,['a.ts']));
 }
});
test('strict reviewer failures have actionable, distinct explanations',()=>{
 const raw=response(m.sha256);
 for(const [text,reason] of [['',/empty/],['bad',/malformed/],[String.fromCharCode(96).repeat(3)+raw,/fence/],[response('b'.repeat(64)),/SHA-256/],[raw.replace('pass','fix'),/findings/],[raw.replace('Checked the patch.','x'.repeat(601)),/600 characters/],[raw.replace('"pass"','"fix","verdict":"pass"'),/duplicate/],[raw.replace('verdict','verd\\u0069ct'),/escaped/]])assert.throws(()=>verdict(text,m),reason);
 assert.equal(verdict(raw,m).verdict,'pass');
});
test('private rejection receipts redact text and never accept invalid verdicts',t=>{
 const folder=temp(t),file=join(folder,'review-response.json');
 for(const text of ['bad foo@example.org /Users/person/secret','Authorization: Bearer abcdefghijklmnop']){
  assert.throws(()=>recordReview(folder,m,'claude',text));
  const row=read(file);
  assert.equal(row.valid,false);assert.equal(row.responseSha256,hash(text));assert.equal(row.sha256,m.sha256);
  assert.doesNotMatch(row.response,/foo@example|person|abcdefgh/);assert.equal(statSync(file).mode&0o777,0o600);
 }
});
function setup(t){
 const root=temp(t),repo=join(root,'repo'),dir=join(root,'config'),id=randomUUID();
 mkdirSync(repo);mkdirSync(dir);
 const git=(...args)=>execFileSync('git',args,{cwd:repo,encoding:'utf8',env:{HOME:root,PATH:process.env.PATH}}).trim();
 git('init','-q','-b','main');mkdirSync(join(repo,'lib/server'),{recursive:true});
 const files=['lib/server/gallery.ts','stock.ts'];
 for(const p of files)writeFileSync(join(repo,p),'export const before=1\n');
 git('add','.');git('-c','user.name=Demo','-c','user.email=demo@example.invalid','commit','-qm','fixture');
 const base=git('rev-parse','HEAD');
 const brief={id,provider:'claude',component:'technology:agents',expires:new Date(Date.now()+600000).toISOString(),
  instructions:'HQ V4: batch\nGoal: Update a const\nFiles: '+files[0]+'\nChecks: static\n---\nFiles: stock.ts\nChecks: static'};
 const policy={v3:{batch:true,token:randomUUID(),tasks:2},enabled:['claude','codex'],receipts:{claude:{status:'Passed'},codex:{status:'Passed'}}};
 const agents=[];
 const local={revision:()=>base,preflight:p=>({base,cli:'mock',bin:p}),hasSpace:()=>true,stop:j=>{j.phase='blocked'}};
 const job=batch({repo,root,brief,base,plan:parse(brief),policy:()=>policy,...local,launch(b,rev,step){
  const a={phase:'working',b,step};agents.push(a);return a;
 }});
 job.advance();assert.equal(agents.length,2);
 for(const a of agents){
  assert.equal(a.b.assignedSources.length,1);assert.equal(a.b.assignedSources[0].content,'export const before=1\n');
  writeFileSync(join(a.step.dest,a.b.allowedFiles[0]),'export const after=2\n');
  a.report='CHANGED\nUpdated';a.phase='review';
 }
 job.advance();job.advance();assert.equal(agents.length,4);
 const reviewer=agents[3];assert.equal(hash(reviewer.b.patchText),reviewer.b.sha256);
 reviewer.report='invalid JSON';reviewer.phase='review';job.advance();assert.equal(job.phase,'testing');agents[2].report='bad';agents[2].phase='review';job.advance();
 assert.equal(job.phase,'blocked');assert.match(job.summary,/malformed JSON/);
 const receipt=join(root,id,'v4.json'),original=readFileSync(receipt,'utf8');
 const taskDir=join(root,id,'task-2/round-0');
 assert.equal(read(join(taskDir,'review-response.json')).valid,false);
 const seen=[];
 local.work=(b,rev,step)=>{
  assert.equal(step.review,true);assert.equal(rev,base);assert.equal(hash(b.patchText),b.sha256);
  assert.equal(readFileSync(join(step.dest,b.diffFile),'utf8'),b.patchText);
  seen.push(b.provider);
  return {phase:'review',report:response(b.sha256)};
 };
 const opts={dir,root,repo,local,receipts:()=>policy.receipts};
 return {id,base,repo,root,dir,taskDir,seen,receipt,original,opts,local,policy,r:recovery(opts)};
}
test('two isolated review-only launches, original outcome untouched, no repeated pass',async t=>{
 const f=setup(t);const ticket=f.r.prepare(f.id);
 assert.equal(ticket.count,2);assert.equal(f.seen.length,0);
 const result=await f.r.run(ticket.token);
 assert.deepEqual(f.seen,['codex','claude']);assert.match(result.message,/finished/);
 assert.equal(readFileSync(f.receipt,'utf8'),f.original);
 assert.throws(()=>f.r.prepare(f.id),/No missing/);await assert.rejects(f.r.run(ticket.token));
});
test('previous V4 receipts without checks or reviewer work with read-only static replay',async t=>{
 const f=setup(t),v=read(f.receipt);
 for(const c of v.children){delete c.snapshot.rounds[0].reviewer;delete c.snapshot.rounds[0].checks;}
 write(f.receipt,v);
 const preview=f.r.prepare(f.id);await f.r.run(preview.token);assert.deepEqual(f.seen,['codex','claude']);
});
test('preview binds digest, original branch and grant lifetime',async t=>{
 const f=setup(t);let now=10;
 const r=recovery({...f.opts,now:()=>now});
 const a=r.prepare(f.id);now+=300001;await assert.rejects(r.run(a.token),/stale/);
 const b=r.prepare(f.id);f.local.revision=()=>'a'.repeat(40);await assert.rejects(r.run(b.token),/commit/);
 f.local.revision=()=>f.base;
 const c=r.prepare(f.id);rmSync(join(f.taskDir,'draft.patch'));writeFileSync(join(f.taskDir,'draft.patch'),'changed');
 await assert.rejects(r.run(c.token),/checksum/);assert.equal(f.seen.length,0);
});
test('bad manifest, traversal, pending queue and unverified provider cannot launch',async t=>{
 const f=setup(t);assert.throws(()=>f.r.prepare('../../other'));
 writeFileSync(join(f.dir,'pending.json'),'{}');assert.throws(()=>f.r.prepare(f.id),/pending/);
 rmSync(join(f.dir,'pending.json'));const a=f.r.prepare(f.id);f.policy.receipts.codex.status='Blocked';
 await assert.rejects(f.r.run(a.token),/Verify/);
 const p=join(f.taskDir,'draft.json'),d=read(p);d.requested='replace';write(p,d);
 assert.throws(()=>f.r.prepare(f.id),/identity/);assert.equal(f.seen.length,0);
});
test('invalid second reply leaves only that patch eligible, without accepting either twice',async t=>{
 const f=setup(t),real=f.local.work;
 f.local.work=(...args)=>{const j=real(...args);if(f.seen.length===2)j.report=response('b'.repeat(64));return j};
 const result=await f.r.run(f.r.prepare(f.id).token);assert.match(result.message,/SHA-256/);
 const ticket=f.r.prepare(f.id);assert.equal(ticket.count,1);await f.r.run(ticket.token);
 assert.deepEqual(f.seen,['codex','claude','claude']);
});
test('stop cancels the current review, preventing all subsequent calls',async t=>{
 const f=setup(t),real=f.local.work;
 f.local.work=(...args)=>{const j=real(...args);j.phase='working';return j};
 const run=f.r.run(f.r.prepare(f.id).token);f.r.stop();const result=await run;
 assert.match(result.message,/stopped/);assert.equal(f.seen.length,1);assert.ok(!f.r.pending);
});
test('interruption is reported once and never automatically resumed',t=>{
 const f=setup(t);write(join(f.dir,'review-pending.json'),{runId:randomUUID()});
 assert.equal(f.r.pending,true);assert.match(f.r.interrupted(),/interrupted/);assert.equal(f.r.pending,false);assert.equal(f.seen.length,0);
});

function fixResponse(b){
 return JSON.stringify({sha256:b.sha256,verdict:'fix',summary:'Incorrect result',findings:[{file:b.allowedFiles[0],line:1,issue:'Wrong number',fix:'Use three.'}]});
}
test('a saved fix does not block the independent review or authorize a builder in review-only mode',async t=>{
 const f=setup(t),review=f.local.work;
 f.local.work=(...args)=>{const result=review(...args);if(f.seen.length===1)result.report=fixResponse(args[0]);return result};
 const r=await f.r.run(f.r.prepare(f.id).token);
 assert.match(r.message,/attention/);assert.deepEqual(f.seen,['codex','claude']);
 const offer=f.r.prepare(f.id,true);
 assert.equal(offer.count,1);assert.equal(offer.cap,4);
 await assert.rejects(f.r.run(offer.token),/mode changed/);
 assert.equal(f.seen.length,2);
});
test('explicit continuation reuses a saved fix, checks new bytes, never repeats a pass or rewrites the original',async t=>{
 const f=setup(t),review=f.local.work;
 f.local.work=(...args)=>{const result=review(...args);if(f.seen.length===1)result.report=fixResponse(args[0]);return result};
 await f.r.run(f.r.prepare(f.id).token);
 const offer=f.r.prepare(f.id,true);
 f.local.work=(b,rev,step)=>{
  if(step.review)return review(b,rev,step);
  assert.equal(b.provider,'claude');assert.equal(b.feedback.findings[0].issue,'Wrong number');
  assert.equal(b.assignedSources[0].content,'export const after=2\n');
  writeFileSync(join(step.dest,b.allowedFiles[0]),'export const after=3\n');
  f.seen.push('correction');return {phase:'review',report:'CHANGED\nCorrected number.'};
 };
 const end=await f.r.run(offer.token,true);
 assert.match(end.message,/ready for founder/);
 assert.deepEqual(f.seen,['codex','claude','correction','codex']);
 assert.equal(readFileSync(f.receipt,'utf8'),f.original);
 assert.throws(()=>f.r.prepare(f.id,true),/Already continued/);
 await assert.rejects(f.r.run(offer.token,true),/stale/);
 assert.equal(read(join(f.root,end.id,'combined.json')).staticOnly,1);
});
test('a changed saved review cannot trigger a correction',async t=>{
 const f=setup(t),review=f.local.work;
 f.local.work=(...args)=>{const result=review(...args);result.report=fixResponse(args[0]);return result};
 const end=await f.r.run(f.r.prepare(f.id).token);
 const ticket=f.r.prepare(f.id,true);
 const path=join(f.root,'review-'+end.id,'task-1/review.json');
 const answer=read(path);answer.findings[0].issue='changed';write(path,answer);
 await assert.rejects(f.r.run(ticket.token,true),/differs/);
 assert.equal(f.seen.length,2);
});
test('an invalid review remains unresolved but the other reviewer finishes',async t=>{
 const f=setup(t),real=f.local.work;
 f.local.work=(...args)=>{const j=real(...args);if(f.seen.length===1)j.report='malformed';return j};
 const result=await f.r.run(f.r.prepare(f.id).token);
 assert.match(result.message,/malformed/);assert.equal(f.seen.length,2);
 const next=f.r.prepare(f.id);assert.equal(next.count,1);assert.match(next.preview,/Task 1/);
});
test('continuation refuses an intervening queue entry or stop before another paid start',async t=>{
 const f=setup(t);
 const pending=join(f.dir,'pending.json');
 const ticket=f.r.prepare(f.id,true);write(pending,{});
 await assert.rejects(f.r.run(ticket.token,true),/pending/);rmSync(pending);
 assert.equal(f.seen.length,0);
 const other=f.r.prepare(f.id,true);f.r.stop();
 await assert.rejects(f.r.run(other.token,true),/stale/);
 assert.equal(f.seen.length,0);
});
test('the saved Tally suite detects a changed first match and input mutation',async t=>{
 const {evaluate}=await import('./evaluate.mjs');
 const f=setup(t),path='lib/bridge/shop-reconciliation.ts',files=[path];
 mkdirSync(join(f.repo,'lib/bridge'),{recursive:true});
 const code='export function reconcileShop(rows:any[],known:any[],stock:any[]){return rows.map(r=>stock.find(x=>x.sourceId===r.sourceId)?.quantity)}';
 writeFileSync(join(f.repo,path),code);
 const git=(...args)=>execFileSync('git',args,{cwd:f.repo,encoding:'utf8',env:{HOME:f.root,PATH:process.env.PATH}}).trim();
 git('add','.');git('-c','user.name=Demo','-c','user.email=demo@example.invalid','commit','-qm','synthetic tally');
 const base=git('rev-parse','HEAD');
 const run=()=>evaluate(f.repo,{files,base},{files,checks:{mode:'tally'}});
 assert.equal(run().failed,0);
 writeFileSync(join(f.repo,path),code.replace('stock.find','stock.slice().reverse().find'));
 assert.ok(run().failed>0);
 writeFileSync(join(f.repo,path),code.replace('return rows','rows.reverse();return rows'));
 assert.ok(run().failed>0);
});
