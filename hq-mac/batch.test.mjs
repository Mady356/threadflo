import {test} from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {mkdtempSync,readFileSync,writeFileSync,mkdirSync,rmSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {batch,total} from './batch.mjs';
import {route} from './plan.mjs';
import {parse} from './handoff.mjs';
import {queue} from './queue.mjs';
import {evaluate} from './evaluate.mjs';

const generic=['HQ V4: batch','Goal: Double each input independently.','Files: math.mjs','Checks: {"fn":"twice","cases":[[[2],4],[[0],0]]}','---','Files: more.mjs','Checks: {"fn":"twice","cases":[[[2],4],[[0],0]]}'].join('\n');
const good='export function twice(x){return x*2}\n',bad='export function twice(x){return x+2}\n';
const request=instructions=>({id:randomUUID(),component:'technology:agents',provider:'claude',instructions,expires:new Date(Date.now()+3600000).toISOString()});
function fixture(t,instructions=generic,limit=1){
 const root=mkdtempSync(join(tmpdir(),'hq v4 ')),repo=join(root,'main');
 t.after(()=>rmSync(root,{recursive:true,force:true}));
 mkdirSync(repo);
 const git=(...args)=>execFileSync('git',args,{cwd:repo,env:{PATH:process.env.PATH,HOME:root},encoding:'utf8'}).trim();
 git('init','-q','-b','main');
 writeFileSync(join(repo,'base.txt'),'base');
 git('add','.');git('-c','user.name=Test','-c','user.email=test@example.invalid','commit','-qm','synthetic');
 writeFileSync(join(repo,'base.txt'),'local');
 const brief=request(instructions),plan=parse(brief),base=git('rev-parse','HEAD');
 const policy={v3:{token:randomUUID(),batch:true,tasks:2,limit},enabled:['claude','codex'],receipts:{codex:{status:'Passed'},claude:{status:'Passed'}}};
 const agents=[],dir=join(root,brief.id),file=join(root,'pending.json');
 const options={stop:j=>{j.stopped=true},root,repo,brief,plan,base,policy:()=>policy,revision:()=>base,preflight:()=>({base,cli:'fake'}),
  launch(b,v,step){
   assert.equal(v,base);assert.equal(step.prepared,true);
   const a={phase:'working',b,step};
   agents.push(a);return a;
  }};
 const last=()=>agents.at(-1);
 const local={revision:options.revision,linked:(b,base,o)=>batch({...options,...o,brief:b,base}),armed:()=>!!policy.v3,disarm:()=>{policy.v3=null}};
 const ready={claude:'ready',codex:'ready'};
 const server={actions:[],call:async b=>{
  server.actions.push(b.op);
  if(b.op==='pickup')return {rows:[brief]};
  if(b.op==='claim')return brief;
  if(b.op==='progress'){
   if(server.conflict)throw Object.assign(Error('revoked'),{status:409});
   server.last=b;
   if(server.fail===b.phase){server.fail=null;throw Error('disconnected')}
   return {id:b.id,phase:b.phase};
  }
  if(b.op==='records')return {sessions:[{id:brief.id,state:server.last.phase,result:server.last.summary,provider:'claude',agent:'mac'}]};
  throw Error('Unexpected operation');
 }};
 const runner=()=>{const tick=queue({file,call:server.call,local});return ()=>tick(ready)};
 return {options,policy,dir,repo,agents,last,runner,server,file,local,root};
}
function complete(j,code=good){
 const {b,step}=j;
 if(step.review){
  assert.ok(existsSync(join(step.dest,b.diffFile)));
  j.report=JSON.stringify({sha256:b.sha256,verdict:'pass',summary:'Reviewed',findings:[]});
 }else{
  writeFileSync(join(step.dest,b.allowedFiles[0]),code);
  j.report='CHANGED\nImplemented.';
 }
 j.phase='review';j.usage={input:12,output:4};
}
test('case-insensitive overlap, unsafe scopes, wrong queue, unknown checks and malformed header rejected',()=>{
 for(const text of [generic.replace('more','MaTh'),generic.replace('more.mjs','math.mjs/x'),generic.replace('more.mjs','../more.mjs'),generic.replace('batch','auto'),generic.replace('math.mjs','config.pem'),generic.replace(/Checks:.*/,'Checks: sales-liked'),generic.replace(/Checks:.*/,'Checks: npm test')])assert.throws(()=>parse(request(text)));
 assert.throws(()=>parse({...request(generic),provider:'cursor'}));
});
test('file and task routing, verified opt-in Cursor, no fallback',t=>{
 const f=fixture(t,generic.replace(/Checks:.*/g,'Checks: static'));
 const p=f.options.plan;
 assert.deepEqual(route(p,f.policy).map(t=>t.builder),['claude','codex']);
 f.policy.v3.cursor=true;assert.throws(()=>route(p,f.policy));
 f.policy.enabled.push('cursor');f.policy.receipts.cursor={status:'Passed'};
 assert.deepEqual(route(p,f.policy).map(t=>t.reviewer),['cursor','cursor']);
});
test('V3 grant, oversized batch and duplicate ID cannot start another batch',t=>{
 const f=fixture(t);
 f.policy.v3.batch=false;assert.throws(()=>batch(f.options));
 f.policy.v3.batch=true;f.policy.v3.tasks=1;assert.throws(()=>batch(f.options));
 f.policy.v3.tasks=2;batch(f.options);assert.throws(()=>batch(f.options));
 assert.equal(f.agents.length,0);
});
test('parallel independent drafts, opposite reviewers, single claim, lost delivery ack retries no work',async t=>{
 const f=fixture(t),tick=f.runner();
 await tick();assert.equal(f.agents.length,2);
 const [a,b]=f.agents;assert.notEqual(a.step.dest,b.step.dest);
 complete(a);await tick();assert.equal(f.agents.length,2);
 complete(b);await tick();assert.equal(f.agents.length,2);
 const next=f.runner();await next();assert.equal(f.agents.length,4);
 const [c,d]=f.agents.slice(2);
 assert.equal(c.b.provider,b.b.provider);assert.equal(d.b.provider,a.b.provider);
 complete(c);complete(d);await next();
 f.server.fail='review';await assert.rejects(next);
 await f.runner()();
 assert.equal(f.policy.v3,null);assert.equal(f.agents.length,4);
 assert.equal(f.server.actions.filter(x=>x==='claim').length,1);
 assert.match(f.server.last.summary,/48 in \/ 16 out/);
});
test('safe checkpoint resumes without rebuilding after rearm',async t=>{
 let tick;
 // Simulate a crash between the initial checkpoint and dispatch by restoring
 // a separately created batch whose initial ACK never arrived.
 const g=fixture(t);g.server.fail='testing';await assert.rejects(g.runner()());
 const grant=g.policy.v3;g.policy.v3=null;tick=g.runner();
 assert.match(await tick(),/re-arm/);assert.equal(g.agents.length,0);
 g.policy.v3={...grant,token:randomUUID()};await tick();assert.equal(g.agents.length,2);
});
test('restart with active agents blocks, revoked claim stops both children',async t=>{
 const f=fixture(t),tick=f.runner();await tick();await f.runner()();
 assert.equal(f.server.last.phase,'blocked');assert.equal(f.agents.length,2);
 const g=fixture(t),next=g.runner();g.local.stop=j=>j.cancel();await next();g.server.conflict=true;
 await next();assert.ok(g.agents.every(j=>j.stopped));assert.equal(g.policy.v3,null);
});
test('tampered checkpoint blocks and launches nothing',async t=>{
 const f=fixture(t);f.server.fail='testing';await assert.rejects(f.runner()());
 writeFileSync(join(f.dir,'v4.json'),'{}');await f.runner()();
 assert.equal(f.server.last.phase,'blocked');assert.equal(f.agents.length,0);
});
test('a failing example overrides a pass and triggers a correction only for the affected task',t=>{
 const f=fixture(t),j=batch(f.options);j.advance();
 complete(f.agents[0],bad);complete(f.agents[1]);j.advance();j.advance();
 complete(f.agents[2]);complete(f.agents[3]);j.advance();j.advance();
 assert.equal(f.agents.length,5);assert.ok(f.last().b.feedback.failedChecks);
 complete(f.last());j.advance();j.advance();complete(f.last());j.advance();
 assert.equal(j.phase,'review');assert.equal(f.agents.length,6);
 assert.deepEqual(j.checkpoint.children.map(x=>x.snapshot.rounds.length),[2,1]);
});
test('off-scope edit blocks entire batch and stops concurrent worker',t=>{
 const f=fixture(t),j=batch(f.options);j.advance();
 writeFileSync(join(f.agents[0].step.dest,'bad.mjs'),good);complete(f.agents[0]);j.advance();
 assert.equal(j.phase,'blocked');assert.ok(f.agents[1].stopped);assert.equal(f.agents.length,2);
});
test('investigation is read-only, cannot expand scope and is counted once',t=>{
 const f=fixture(t,generic.replace('batch','investigate')),j=batch(f.options);j.advance();
 assert.equal(f.agents.length,1);assert.ok(f.last().step.review);
 f.last().report='["one","two"]';f.last().phase='review';j.advance();
 const resumed=batch({...f.options,resume:j.checkpoint});resumed.advance();
 assert.equal(f.agents.length,3);assert.match(f.last().b.task,/two/);
 assert.deepEqual(f.last().b.allowedFiles,['more.mjs']);
});
test('uncertain investigation stops before drafts and reports gaps in usage',t=>{
 const f=fixture(t,generic.replace('batch','investigate')),j=batch(f.options);j.advance();
 f.last().report='[]';f.last().phase='review';j.advance();
 assert.equal(j.phase,'blocked');assert.equal(f.agents.length,1);
 assert.deepEqual(total([{usage:{usd:0.25}},{usage:{input:9,output:2}},{}]),{knownUSD:0.25,missingUSD:2,input:9,output:2,reported:1});
});
test('new grant token, disabled provider or lost verification prevents remaining calls',t=>{
 for(const change of [f=>f.policy.v3={...f.policy.v3,token:randomUUID()},f=>f.policy.enabled.pop(),f=>f.policy.receipts.claude.status='Failed']){
  const f=fixture(t),j=batch(f.options);j.advance();change(f);j.advance();
  assert.equal(j.phase,'blocked');assert.ok(f.agents.every(a=>a.stopped));
 }
});
test('V4 supports executable examples on a standalone TypeScript application helper',t=>{
 const f=fixture(t,generic.replace('math.mjs','math.ts')),p={...f.options.plan.tasks[0],v4:true};
 const run=()=>evaluate(f.root,{files:p.files},p);
 const write=op=>writeFileSync(join(f.root,'math.ts'),'export function twice(x: number): number {return x'+op+'2}');
 write('+');assert.equal(run().failed,1);
 write('*');assert.equal(run().failed,0);
});
test('three tasks queue behind two slots and cannot continue on a moved commit',t=>{
 const f=fixture(t,generic+'\n---\nFiles: third.ts\nChecks: static');
 f.policy.v3.tasks=3;
 let current=f.options.base;
 const j=batch({...f.options,revision:()=>current});j.advance();
 assert.equal(f.agents.length,2);assert.equal(j.checkpoint.max,12);
 current='changed';j.advance();assert.equal(j.phase,'blocked');assert.ok(f.agents.every(a=>a.stopped));
});

function requestFix(agent,issue){
 complete(agent);
 agent.report=JSON.stringify({sha256:agent.b.sha256,verdict:'fix',summary:issue,findings:[{file:agent.b.allowedFiles[0],line:1,issue,fix:'Address the example.'}]});
}
test('two correction rounds return to the same builder with fresh reviews and stop on the third finding',t=>{
 const f=fixture(t,generic,2),j=batch(f.options);
 j.advance();complete(f.agents[0]);complete(f.agents[1]);j.advance();j.advance();
 complete(f.agents[3]);requestFix(f.agents[2],'first');j.advance();
 for(const issue of ['second','third']){
  j.advance();const builder=f.last();
  assert.equal(builder.b.provider,'claude');
  assert.equal(builder.b.feedback.findings[0].issue,issue==='second'?'first':'second');
  complete(builder,good+'// '+issue+'\n');j.advance();j.advance();
  assert.equal(f.last().b.provider,'codex');requestFix(f.last(),issue);j.advance();
 }
 assert.equal(j.phase,'blocked');
 assert.equal(f.agents.length,8);assert.equal(j.checkpoint.partial,true);
 assert.deepEqual(j.checkpoint.children.map(x=>x.phase),['blocked','review']);
 assert.match(j.summary,/Correction limit/);
 assert.equal(new Set(j.checkpoint.children[0].snapshot.rounds.map(r=>r.sha256)).size,3);
});
test('dispute leaves a running sibling alive and its reviewer can still launch',t=>{
 const f=fixture(t,generic,2),j=batch(f.options);j.advance();
 Object.assign(f.agents[0],{phase:'review',report:'DISPUTE Ambiguous scope'});
 j.advance();assert.equal(j.phase,'testing');assert.ok(!f.agents[1].stopped);
 complete(f.agents[1]);j.advance();j.advance();complete(f.last());j.advance();
 assert.equal(f.agents.length,3);assert.equal(j.checkpoint.children[1].phase,'review');
 assert.equal(j.phase,'blocked');assert.match(j.summary,/Ambiguous scope/);
});
test('a second distinct finding can be fixed without repeating the successful task',t=>{
 const f=fixture(t,generic,2),j=batch(f.options);
 j.advance();complete(f.agents[0]);complete(f.agents[1]);j.advance();j.advance();
 complete(f.agents[3]);requestFix(f.agents[2],'first');j.advance();
 for(const i of [1,2]){
  j.advance();complete(f.last(),good+'// change '+i+'\n');j.advance();j.advance();
  if(i===1)requestFix(f.last(),'second');else complete(f.last());
  j.advance();
 }
 assert.equal(j.phase,'review',j.summary);assert.equal(j.checkpoint.ledger.filter(x=>x.task===2).length,2);
 assert.equal(j.checkpoint.ledger.filter(x=>x.task===1).length,6);
});
