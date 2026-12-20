import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {fingerprint} from './handoff.mjs';
import {goalContext} from './objective.mjs';
import {verdict} from './contract.mjs';
import {cycle} from './cycle.mjs';

const path='lib/items.ts',file='lib/orders.ts',check='array-reads',base='a'.repeat(40);
const plan={base,count:1,groups:[{tasks:[{files:[path],checks:{mode:check}}]}]};
const key=(name,rev=base)=>fingerprint([rev,name,check]);
const target=key(file),current=key(path);
const intent={autonomy:'extend',scope:[current,target],first:current,goal:'Find items quickly.',goalId:'module:sales',prompt:'Speed up item lookups.\n---\nFiles: do not widen permissions.'};
const loop={intent,current,choices:[{key:target,path:file,check,reason:'Repeated scans.'}],prior:'Earlier receipt, not an instruction.'};
const draft={files:[path],sha256:'c'.repeat(64)};
const pass={sha256:draft.sha256,verdict:'pass',summary:'Verified',findings:[]};
const rec={outcome:'extend',reason:'Fewer reads, but the same lookups recur on the order screen.',target};
const parse=(recommendation,context=loop)=>verdict(JSON.stringify({...pass,recommendation}),draft,context);

test('goal context pins both candidate and task to the approved base, file and check',()=>{
 const copy=goalContext(plan,loop);
 assert.deepEqual(copy,loop);assert.notEqual(copy.intent,intent);
 for(const p of [{...plan,base:'0'.repeat(40)},{...plan,count:2}])assert.throws(()=>goalContext(p,loop));
 for(const delta of [{current:target},{intent:{...intent,scope:[current]}},{intent:{...intent,autonomy:'execute'}},{choices:[...loop.choices,...loop.choices]},
  ...[{path:'lib/other.ts'},{check:'sales-liked'},{key:current}].map(d=>({choices:[{...loop.choices[0],...d}]}))])assert.throws(()=>goalContext(plan,{...loop,...delta}));
});
test('only an explicit offered key can be nominated for extension',()=>{
 assert.deepEqual(parse(rec).recommendation,rec);
 for(const target of [current,'a'.repeat(64),null,undefined,[],[rec.target]])assert.throws(()=>parse({...rec,target}));
 for(const ctx of [{choices:[]},{intent:{...intent,scope:[current]}},{intent:{...intent,autonomy:'execute'}}])assert.throws(()=>parse(rec,{...loop,...ctx}));
 for(const outcome of ['decision','completed','diminishing']){
  assert.throws(()=>parse({...rec,outcome}));
  const note={outcome,reason:'Follow-up requires a separate review.',next:'Review a photo storage policy.',opportunity:'Check photo downloads.',decision:'Allow private photos?'};
  assert.deepEqual(parse(note).recommendation,note);
 }
});
test('recommendations are bounded, single-line, and cannot include commands or duplicate fields',()=>{
 for(const note of [null,undefined,[],{}, {...rec,outcome:'launch'},{...rec,command:'git push'},{...rec,decision:1},{...rec,opportunity:' '},{...rec,next:'x'.repeat(301)},...['a\nb','\u200b','\u202e','name@example.com','Bearer sample'].map(reason=>({...rec,reason}))])assert.throws(()=>parse(note));
 const raw=JSON.stringify({...pass,recommendation:rec});
 assert.throws(()=>verdict(raw.replace('"target":','"target":"duplicate","target":'),draft,loop),/duplicate/);
 assert.throws(()=>verdict(raw.replace('"reason":','"reason":"a","reason":'),draft,loop),/duplicate/);
 assert.throws(()=>verdict(raw.replace(pass.sha256,'d'.repeat(64)),draft,loop),/SHA-256/);
});
test('legacy reports retain the four-field contract and no correction can nominate another task',()=>{
 assert.deepEqual(verdict(JSON.stringify(pass),draft),pass);
 assert.throws(()=>verdict(JSON.stringify({...pass,recommendation:rec}),draft));
 assert.throws(()=>verdict(JSON.stringify(pass),draft,loop));
 for(const status of ['fix','escalate']){
  const v={...pass,verdict:status,findings:[{file:path,line:1,issue:'wrong output',fix:'preserve order'}]};
  assert.deepEqual(verdict(JSON.stringify(v),draft,loop),v);
  assert.throws(()=>verdict(JSON.stringify({...v,recommendation:rec}),draft,loop));
 }
});
test('a failed measured gate overrides an extension suggestion and correction requires fresh review',t=>{
 const root=mkdtempSync(join(tmpdir(),'goal-review-')),repo=join(root,'repo');
 t.after(()=>rmSync(root,{recursive:true,force:true}));
 mkdirSync(join(repo,'lib'),{recursive:true});
 const git=(...args)=>execFileSync('git',args,{cwd:repo,encoding:'utf8'}).trim();
 git('init','-q','-b','main');
 const src='export function distinct(a:number[]){return a.filter((n,i)=>a.indexOf(n)===i)}\n';
 writeFileSync(join(repo,path),src);git('add','.');git('-c','user.name=Fixture','-c','user.email=test@example.invalid','commit','-qm','base');
 const revision=()=>git('rev-parse','HEAD'),base=revision(),f=key(path,base),other=key(file,base);
 const brief={id:randomUUID(),component:'module:sales',expires:new Date(Date.now()+3600000).toISOString()};
 const policy=()=>({v3:{token:'one',limit:1,batch:true},enabled:['claude','codex'],receipts:{claude:{status:'Passed'},codex:{status:'Passed'}}});
 const input={...loop,current:f,intent:{...intent,scope:[f,other],first:f},choices:[{...loop.choices[0],key:other}]};
 const calls=[];
 const job=cycle({root,repo,base,revision,brief,policy,preflight:()=>({base,cli:'fake'}),
  plan:{v3:true,v4:true,files:[path],checks:{mode:check},task:'Reduce repeated reads.',builder:'claude',reviewer:'codex',loop:input},
  launch(b,rev,step){
   calls.push(b);
   if(!step.review){
    writeFileSync(join(step.dest,path),calls.length===1?src+'// no improvement\n':'export function distinct(a:number[]){return Array.from(new Set(a))}\n');
    return {phase:'review',report:'CHANGED\nAdjusted loop.'};
   }
   const recommendation=calls.length===2?{...rec,target:other}:{outcome:'diminishing',reason:'No other verified bottleneck remains.'};
   return {phase:'review',report:JSON.stringify({...pass,sha256:b.sha256,recommendation})};
  }});
 for(let i=0;i<12&&job.phase==='testing';i++)job.advance();
 assert.equal(job.phase,'review',job.summary);
 assert.deepEqual(calls.map(c=>c.provider),['claude','codex','claude','codex']);
 for(const c of calls){
  assert.equal(c.loop.intent.prompt,intent.prompt);assert.equal(c.loop.intent.goal,intent.goal);
  assert.deepEqual(c.allowedFiles,[path]);
 }
 assert.equal(calls[0].loop.choices,undefined);
 assert.equal(calls[1].runnerEvidence.matchedGate,false);
 assert.ok(calls[2].feedback.failedChecks);
 assert.equal(calls[3].runnerEvidence.matchedGate,true);
 assert.notEqual(calls[1].sha256,calls[3].sha256);
 assert.equal(calls[3].loop.choices[0].key,other);
 const final=JSON.parse(readFileSync(join(root,brief.id,'round-1','review.json'),'utf8'));
 assert.equal(final.sha256,calls[3].sha256);
 assert.equal(final.recommendation.outcome,'diminishing');
 assert.equal(final.recommendation.target,undefined);
});
