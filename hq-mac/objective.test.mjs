import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {execFileSync} from 'node:child_process';
import {coordinator,compile,overlap,preview,combined,followup} from './objective.mjs';
import {batch} from './batch.mjs';
import {parse} from './handoff.mjs';
const drill=readFileSync(new URL('./drill.txt',import.meta.url),'utf8');
const base='1'.repeat(40);
const tiny=drill.split('\n---\n')[0];
const ids=['module:inventory','module:purchase'];
const read=p=>JSON.parse(readFileSync(p,'utf8'));
function fixture(t){
 const root=mkdtempSync(join(tmpdir(),'thr v5 ')),repo=join(root,'repo'),dir=join(root,'private');
 mkdirSync(repo);mkdirSync(dir);
 t.after(()=>rmSync(root,{recursive:true,force:true}));
 const git=(...args)=>execFileSync('git',args,{cwd:repo,env:{PATH:process.env.PATH,HOME:root},encoding:'utf8'}).trim();
 git('init','-q','-b','main');writeFileSync(join(repo,'README.md'),'fixture');
 git('add','.');git('-c','user.name=Test','-c','user.email=test@example.invalid','commit','-qm','fixture');
 const f={root,repo,dir,git,stamp:Date.now(),base:git('rev-parse','HEAD'),sessions:[],starts:[],events:[],receipts:{claude:{status:'Passed'},codex:{status:'Passed'}}};
 const local={revision:()=>f.base,hasSpace:()=>!f.low,probe:()=>({claude:'ready',codex:'ready'}),
  linked:(brief,base,options)=>batch({...options,brief,base,repo,root,revision:local.revision,preflight:()=>({base,cli:'fake'}),
   stop(j){j.stopped=true},now:()=>f.stamp,launch(b,v,step){
    const j={b,step,phase:'working',spawned:f.stamp,usage:{input:10,output:3}};
    f.starts.push(j);return j;
   }})};
 const call=async b=>{
  f.events.push(b.op);
  if(b.op==='ratings')return ids.map(component=>({component,name:component}));
  if(b.objectiveCheck&&f.conflict&&f.sessions.length)f.active=true;
  if(b.objectiveCheck)return {sessions:f.active?[{state:'assigned',phase:'queued'}]:[]};
  if(b.op==='brief'){f.sessions.push({...b,state:'assigned',phase:'queued'});return {id:b.id,provider:b.provider}}
  const r=f.sessions.find(x=>x.id===(b.id||b.checkId));
  if(b.op==='claim'){
   Object.assign(r,{agent:'mac',phase:'working',claim:b.claim});
   return {...r,component:f.mismatch?'module:sales':r.component,instructions:r.request,expires:new Date(f.stamp+86400000).toISOString()};
  }
  if(b.op==='progress'){
   assert.equal(r.claim,b.claim);
   if(f.revoked)throw Object.assign(Error(),{status:409});
   if(b.phase!=='testing')Object.assign(r,{result:b.summary,state:b.phase});
   r.phase=b.phase;
   if(b.phase==='review'&&f.lost){f.lost--;throw Error('lost reply')}
   return {id:b.id,phase:b.phase};
  }
  if(b.op==='records')return {sessions:[{...r,result:f.badRead?'wrong':r.result}]};
  assert.fail('unknown RPC');
 };
 const wait=async()=>{
  f.stamp+=300;
  for(const j of f.starts.filter(x=>x.phase==='working')){
   const {b,step}=j;
   j.exited=f.stamp;j.phase='review';
   if(step.review){
    j.report=JSON.stringify({sha256:b.sha256,verdict:f.escalate?'escalate':'pass',summary:'Checked the file',findings:[]});
    continue;
   }
   mkdirSync(join(step.dest,'hq-checks'),{recursive:true});
   writeFileSync(join(step.dest,b.allowedFiles[0]),'export function '+b.checks.fn+'(a,b){return '+(f.wrong?'a+b':'a-b')+'}\n');
   f.wrong=false;j.report='CHANGED\nCompleted.';
  }
  f.onWait?.();
 };
 f.make=()=>coordinator({dir,repo,root,call,local,receipts:()=>f.receipts,notify:()=>{},now:()=>f.stamp,wait});
 f.c=f.make();
 f.run=async (text=drill,repairs=false)=>{
  const a=await f.c.prepare(text);const end=await f.c.start(a.token,repairs);
  return read(join(root,'objective-'+end.id,'objective.json'));
 };
 return f;
}
test('paired builders even for two server modules, stable preview and correct counts',()=>{
 const p=compile(drill.replaceAll('hq-checks/','lib/server/'),base);
 assert.deepEqual(p.groups[0].tasks.map(x=>x.builder),['claude','codex']);
 assert.match(preview(p),/6 starts without repairs/);
 assert.equal(compile(drill,base).key,compile(drill.replaceAll('\n','\r\n'),base).key);
 assert.doesNotThrow(()=>compile(drill.replace('Component:','Base: 11111111\nComponent:'),base));
 assert.throws(()=>parse({instructions:drill}));
});
test('bad base, ambiguous sections, overlapping files, credentials and scope expansion rejected',()=>{
 for(const x of [drill.replace('Component:','Base: 00000000\nComponent:'),drill.replace('reserved-v5','AVAILABLE-v5'),drill.replace('reserved-v5','../oops'),drill.replace('available-v5.mjs','credentials.json'),drill.replace('---','--- '),drill.replace('Checks:','Checks: shell\n'),drill.replace('Goal:','Goal: \u202e'),drill.replace(/Checks:.*/,'Checks: static'),drill.replace('Goal:','Goal: secret="abc123456789abcdef"'),drill+'\n---\n'+tiny.split('\n').slice(2).join('\n')])assert.throws(()=>compile(x,base));
});
test('overlap uses measured process intervals only',()=>{
 assert.equal(overlap([{provider:'claude',started:10,finished:80},{provider:'codex',spawned:20,exited:60}]),0);
 assert.equal(overlap([{provider:'claude',spawned:10,exited:50},{provider:'codex',spawned:40,exited:60}]),10);
});
test('preview does not launch or write assignments, grant is single use and expires',async t=>{
 const f=fixture(t),p=await f.c.prepare(drill);
 assert.equal(f.sessions.length,0);assert.equal(f.starts.length,0);
 f.stamp+=300001;
 await assert.rejects(f.c.start(p.token,false),/expired/);
 await assert.rejects(f.c.start(p.token,false),/expired/);
});
test('unknown component, pending work, missing verification and low space rejected',async t=>{
 const f=fixture(t);
 await assert.rejects(f.c.prepare(drill.replace('module:inventory','module:other')),/Unknown/);
 f.active=true;await assert.rejects(f.c.prepare(drill),/existing/);
 f.active=false;f.low=true;await assert.rejects(f.c.prepare(drill),/space/);
 f.low=false;f.receipts.codex.status='Failed';await assert.rejects(f.c.prepare(drill),/Verify/);
 assert.equal(f.sessions.length,0);
});
test('commit changed since preview blocks before first HQ write',async t=>{
 const f=fixture(t),a=await f.c.prepare(drill);
 f.base=base;await assert.rejects(f.c.start(a.token,false),/commit/);
 assert.equal(f.sessions.length,0);
});
test('two map sessions complete, combined checks pass, lost receipt reply never re-launches and duplicate blocked',async t=>{
 const f=fixture(t);f.lost=1;
 const s=await f.run();
 assert.equal(s.status,'Founder review',s.reason);assert.equal(s.combined.cases,9);
 assert.equal(f.starts.length,6);assert.equal(f.sessions.length,2);
 assert.equal(s.runs.every(r=>r.confirmed),true);assert.equal(f.git('status','--porcelain'),'');
 assert.ok(overlap(s.runs[0].ledger)>0);
 await assert.rejects(f.c.prepare(drill),/receipt/);
});
test('no correction grant prevents a third call after a wrong answer',async t=>{
 const f=fixture(t);f.wrong=true;const s=await f.run(tiny);
 assert.equal(f.starts.length,2);assert.equal(s.status,'Stopped');
 assert.equal(f.sessions[0].state,'blocked');
});
test('opted-in repair rebuilds and rechecks once',async t=>{
 const f=fixture(t);f.wrong=true;const s=await f.run(tiny,true);
 assert.equal(f.starts.length,4);assert.equal(s.status,'Founder review',s.reason);
 assert.equal(s.combined.cases,3);
});
test('review escalation prevents next component',async t=>{
 const f=fixture(t);f.escalate=true;const s=await f.run();
 assert.equal(f.sessions.length,1);assert.equal(s.status,'Stopped');
});
test('stop before review prevents further work and returns a blocked receipt',async t=>{
 const f=fixture(t);f.onWait=()=>f.c.stop();const s=await f.run();
 assert.equal(s.status,'Stopped');assert.equal(f.starts.length,2);assert.equal(f.sessions.length,1);
});
test('clock expiry between stages disarms the remaining objective',async t=>{
 const f=fixture(t);f.onWait=()=>f.stamp+=2700001;const s=await f.run(tiny);
 assert.equal(s.status,'Stopped');assert.equal(f.starts.length,1);
});
test('claim mismatch cannot start a CLI and recovery only reports the interruption',async t=>{
 const f=fixture(t);f.mismatch=true;await assert.rejects(f.run(tiny),/Confirming/);
 assert.equal(f.starts.length,0);assert.ok(f.c.pending);
 await f.make().recover();assert.equal(f.sessions[0].state,'blocked');assert.equal(f.c.pending,false);
});
test('uncertain result stops before next assignment and recovery never re-executes',async t=>{
 const f=fixture(t);f.lost=3;await assert.rejects(f.run(),/Confirming/);
 assert.equal(f.sessions.length,1);assert.ok(f.c.pending);
 await f.make().recover();assert.equal(f.starts.length,4);assert.equal(f.sessions.length,1);
 assert.equal(f.c.pending,false);
});
test('wrong readback cannot unlock next component',async t=>{
 const f=fixture(t);f.badRead=true;await assert.rejects(f.run(),/Confirming/);
 assert.equal(f.sessions.length,1);assert.equal(f.starts.length,4);
});
test('newly occupied component stops advancement after confirmed first delivery',async t=>{
 const f=fixture(t);f.conflict=true;const s=await f.run();
 assert.match(s.reason,/New work/);assert.equal(f.sessions.length,1);
 assert.equal(s.runs[0].confirmed,true);assert.equal(f.starts.length,4);
});
test('replay refuses changed patch bytes and keeps the real checkout clean',async t=>{
 const f=fixture(t);const s=await f.run(tiny),g=s.plan.groups[0];
 const dir=join(f.root,g.id,'task-1','round-0');
 const m=read(join(dir,'draft.json'));
 rmSync(join(dir,'draft.patch'));writeFileSync(join(dir,'draft.patch'),'unreviewed');
 assert.throws(()=>combined(f.repo,f.root,s.plan.base,[{dir,m,t:g.tasks[0]}]),/checksum/);
 assert.equal(f.git('status','--porcelain'),'');
});
test('follow-up only references known identifiers and numeric outcomes',async t=>{
 const f=fixture(t);const s=await f.run(tiny);
 s.runs[0].summary='INJECT_COMMAND';s.plan.goal='INJECT_COMMAND';
 assert.doesNotMatch(followup(s),/INJECT_COMMAND/);
 assert.ok(followup(s).includes(s.runs[0].id));
});
test('no launch during recovery from a crash while assembling drafts',async t=>{
 const f=fixture(t);f.lost=3;await assert.rejects(f.run(tiny),/Confirming/);
 const id=read(join(f.dir,'objective-pending.json')).id;
 const path=join(f.root,'objective-'+id,'objective.json'),s=read(path);
 s.runs[0].phase='checking';s.runs[0].summary='Preliminary pass';
 writeFileSync(path,JSON.stringify(s));Object.assign(f.sessions[0],{state:'assigned',phase:'testing',result:null});
 await f.make().recover();
 assert.equal(f.sessions[0].state,'blocked');assert.equal(f.starts.length,2);assert.equal(f.c.pending,false);
});

test('an explicitly independent component runs after an escalation without declaring a full pass',async t=>{
 const f=fixture(t);f.escalate=true;
 f.onWait=()=>{if(f.sessions[0]?.phase==='blocked'||f.sessions.length===2)f.escalate=false};
 const s=await f.run(drill.replace('Component: module:purchase','Component: module:purchase [independent]'),true);
 assert.equal(s.status,'Stopped');assert.equal(s.partial,true);assert.equal(s.cap,18);
 assert.deepEqual(s.runs.map(x=>x.phase),['blocked','review']);assert.equal(s.combined.cases,3);
 assert.equal(s.runs.every(x=>x.confirmed),true);
});
test('V5 uses two corrections only when approved and does not accept mixed dependency declarations',()=>{
 assert.throws(()=>compile(drill.replace('Component: module:inventory','Component: module:inventory [independent]'),base),/independence/);
 assert.match(preview(compile(drill,base)),/18 maximum/);
});
