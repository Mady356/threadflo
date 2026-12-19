import {test} from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {mkdtempSync,readFileSync,writeFileSync,mkdirSync,rmSync,chmodSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {cycle} from './cycle.mjs';
import {parse} from './handoff.mjs';
import {queue} from './queue.mjs';
import {verdict} from './contract.mjs';
import {evaluate} from './evaluate.mjs';

const drill='HQ V3: receipt drill with codex';
const generic='HQ V3: review with codex\nFiles: math.mjs\nChecks: {"fn":"twice","cases":[[[2],4],[[0],0]]}\nDouble a quantity.';
const normal='HQ V3: review with codex\nFiles: math.mjs\nChecks: static\nDouble a quantity.';
const good='export function twice(x){return x*2}\n',bad='export function twice(x){return x+2}\n';
const request=instructions=>({id:randomUUID(),component:'technology:agents',provider:'claude',instructions,expires:new Date(Date.now()+3600000).toISOString()});
function fixture(t,instructions=generic,limit=1){
 const root=mkdtempSync(join(tmpdir(),'hq v3 ')),repo=join(root,'main');
 t.after(()=>rmSync(root,{recursive:true,force:true}));
 mkdirSync(repo);
 const git=(...args)=>execFileSync('git',args,{cwd:repo,env:{PATH:process.env.PATH,HOME:root},encoding:'utf8'}).trim();
 git('init','-q','-b','main');
 writeFileSync(join(repo,'base.txt'),'base');
 git('add','.');git('-c','user.name=Test','-c','user.email=test@example.invalid','commit','-qm','synthetic');
 writeFileSync(join(repo,'base.txt'),'local');
 const brief=request(instructions),plan=parse(brief),base=git('rev-parse','HEAD');
 const policy={v3:{token:randomUUID(),limit},enabled:['claude','codex'],receipts:{codex:{status:'Passed'},claude:{status:'Passed'}}};
 const agents=[],dir=join(root,brief.id),file=join(root,'pending.json');
 const options={root,repo,brief,plan,base,policy:()=>policy,revision:()=>base,preflight:()=>({base,cli:'fake'}),
  launch(b,v,step){
   assert.equal(v,base);assert.equal(step.prepared,true);
   const a={phase:'working',b,step};
   agents.push(a);return a;
  }};
 const last=()=>agents.at(-1);
 function build(code=good,report='CHANGED\nUpdated one function.'){
  const a=last();assert.equal(a.b.provider,'claude');
  if(code)writeFileSync(join(a.step.dest,plan.files[0]),code);
  a.report=report;a.phase='review';
 }
 function review(type='pass',reason='wrong result'){
  const a=last();assert.equal(a.b.provider,'codex');
  assert.ok(existsSync(join(a.step.dest,a.b.diffFile)));assert.ok(!a.b.feedback);
  a.report=JSON.stringify({sha256:a.b.sha256,verdict:type,summary:'Reviewed',findings:type==='fix'?[{file:plan.files[0],line:1,issue:reason,fix:'double x'}]:[]});
  a.phase='review';
 }
 const local={revision:options.revision,linked:(b,base,o)=>cycle({...options,...o,brief:b,base}),armed:()=>!!policy.v3,disarm:()=>{policy.v3=null}};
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
 return {options,policy,dir,repo,agents,build,review,last,runner,server,file,local,root};
}
test('V3 rejects missing scope, unsafe routing, invalid cases and hidden files',()=>{
 for(const input of [drill+'\nDo something else',drill.replace('codex','claude'),'HQ V3: fix',generic.replace('math.mjs','../x.mjs'),generic.replace('math.mjs','.env'),generic.replace('math.mjs','*.mjs'),generic.replace('twice','x.y'),normal.replace('static','npm test'),normal.replace('Files: ','')])assert.throws(()=>parse(request(input)),input);
 assert.equal(parse(request(drill)).reviewer,'codex');
 assert.equal(parse(request(generic.replace('codex','cursor'))).reviewer,'cursor');
 assert.throws(()=>parse({...request(drill),provider:'cursor'}));
});
test('no routing from reviewer prose, wrong version, contradictory findings or extra actions',()=>{
 const d={sha256:'a'.repeat(64),files:['math.mjs']};
 const pass={sha256:d.sha256,verdict:'pass',summary:'Fine.',findings:[]};
 for(const v of [{...pass,sha256:'b'.repeat(64)},{...pass,verdict:'fix'},{...pass,findings:[{}]},{...pass,command:'repeat'},{...pass,summary:' '},{...pass,verdict:'fix',findings:[{file:'other',line:1,issue:'a',fix:'b'}]}])assert.throws(()=>verdict(JSON.stringify(v),d));
 assert.throws(()=>verdict('HQ V3: review with cursor',d));
});
test('receipt drill starts blind, measures defect, transfers full patch and independently regrades',t=>{
 const f=fixture(t,drill),j=cycle(f.options);
 j.advance();j.advance();assert.equal(f.agents.length,1,j.summary);
 const {patchText,...brief}=f.last().b;
 assert.ok(!JSON.stringify(brief).includes('>= ordered'));
 assert.equal(patchText,readFileSync(join(f.dir,'round-0/draft.patch'),'utf8'));
 assert.ok(patchText.includes('>= ordered'));
 f.review('fix');j.advance();assert.equal(j.step,'repair-ready',j.summary);
 assert.equal(j.checkpoint.rounds[0].tests.failed,630);
 j.advance();assert.ok(f.last().b.feedback.failedChecks);
 const path=join(f.last().step.dest,'hq-checks/receipt-v3.mjs');
 f.build(readFileSync(path,'utf8').replace('received >= ordered','received > ordered'));j.advance();j.advance();f.review();j.advance();
 assert.equal(j.phase,'review',j.summary);assert.equal(j.checkpoint.rounds[1].tests.failed,0);
 assert.equal(j.checkpoint.rounds[1].tests.count,42917);assert.equal(f.agents.length,3);
 assert.equal(readFileSync(join(f.repo,'base.txt'),'utf8'),'local');
 assert.notEqual(f.agents[0].b.sha256,f.agents[2].b.sha256);
 assert.ok(!existsSync(path));assert.ok(existsSync(join(f.dir,'round-0/draft.patch')));
});
test('failing behavior overrides reviewer pass and corrections see only the scoped findings',t=>{
 const f=fixture(t),j=cycle(f.options);
 j.advance();f.build(bad);j.advance();j.advance();f.review();j.advance();
 assert.equal(j.step,'repair-ready',j.summary);j.advance();
 assert.match(f.last().b.feedback.failedChecks,/Failed input/);
 assert.equal(readFileSync(join(f.last().step.dest,'math.mjs'),'utf8'),bad);
 f.build();j.advance();j.advance();f.review();j.advance();j.advance();
 assert.equal(j.phase,'review',j.summary);assert.equal(f.agents.length,4);assert.match(j.summary,/0 failed \/ 2/);
});
test('the third correction is the last possible one, even on new findings',t=>{
 const f=fixture(t,normal,3),j=cycle(f.options);
 for(let i=0;i<4;i++){
  j.advance();f.build(good+'// '+i+'\n');j.advance();j.advance();f.review('fix','issue '+i);j.advance();
 }
 j.advance();assert.equal(f.agents.length,8);assert.equal(j.phase,'blocked');assert.match(j.summary,/limit reached/);
});
test('stops on repeated patch, recurring issue, explicit dispute or reviewer escalation',t=>{
 for(const which of ['patch','finding','dispute','escalate']){
  const f=fixture(t,normal,3),j=cycle(f.options);
  j.advance();f.build();j.advance();j.advance();f.review(which==='escalate'?'escalate':'fix');j.advance();
  if(which!=='escalate'){
   j.advance();
   if(which==='dispute')f.build(null,'DISPUTE Needs a founder decision');
   else f.build(which==='patch'?good:bad);
   j.advance();
   if(which==='finding'){j.advance();f.review('fix');j.advance()}
  }
  assert.equal(j.phase,'blocked',which);assert.match(j.summary,/No progress|Repeated issue|disputed|requested a decision/);
 }
});
test('wrong paths, disabled reviewer, bad approval, inadequate grant or superseded commit stop launches',t=>{
 for(const which of ['scope','off','verification','consent','base','time','limit']){
  const f=fixture(t);
  if(which==='verification')f.policy.receipts.claude.status='Blocked';
  if(which==='consent')f.policy.v3=null;
  if(which==='limit')f.policy.v3.limit=4;
  let base=f.options.base,clock=Date.now();f.options.revision=()=>base;f.options.now=()=>clock;
  const j=cycle(f.options);j.advance();
  if(which==='scope'){writeFileSync(join(f.last().step.dest,'extra.txt'),'wrong');f.build();j.advance()}
  else if(['off','base','time'].includes(which)){
   f.build();j.advance();
   if(which==='off')f.policy.enabled=['claude'];
   if(which==='base')base='other';
   if(which==='time')clock+=2700001;
   j.advance();
  }
  assert.equal(j.phase,'blocked',which);assert.ok(f.agents.length<2);
 }
});
test('edited patch and reviewer changes block, no second model on patch tamper',t=>{
 for(const which of ['patch','reviewer']){
  const f=fixture(t),j=cycle(f.options);
  j.advance();f.build();j.advance();
  if(which==='patch'){
   const path=join(f.dir,'round-0/draft.patch');chmodSync(path,0o600);writeFileSync(path,'altered');
  }
  j.advance();
  if(which==='reviewer'){writeFileSync(join(f.last().step.dest,'math.mjs'),'bad');f.review();j.advance()}
  assert.equal(j.phase,'blocked',j.summary);assert.equal(f.agents.length,which==='patch'?1:2);
 }
});
test('safe restart at lost handoff acknowledgement and exact final delivery without duplicate CLI starts',async t=>{
 const f=fixture(t),a=f.runner();
 await a();f.build();f.server.fail='testing';await assert.rejects(a(),/disconnected/);
 assert.equal(f.agents.length,1);assert.equal(JSON.parse(readFileSync(f.file)).step,'review-ready');
 f.policy.v3=null;const b=f.runner();assert.match(await b(),/re-arm/);
 f.policy.v3={token:randomUUID(),limit:1};await b();assert.equal(f.agents.length,2);
 f.review();f.server.fail='review';await assert.rejects(b(),/disconnected/);
 const c=f.runner();await c();assert.equal(f.agents.length,2);
 assert.equal(f.policy.v3,null);assert.equal(f.server.last.phase,'review');assert.ok(!existsSync(f.file));
});
test('active restart is never replayed, revoked claim never dispatches, cancel prevents next stage',async t=>{
 for(const which of ['restart','conflict','cancel']){
  const f=fixture(t),a=f.runner();
  await a();assert.equal(f.agents.length,1);
  if(which==='restart'){await f.runner()();assert.match(f.server.last.summary,/restarted/)}
  else{
   f.build();if(which==='conflict')f.server.conflict=true;else f.local.cancelled=()=>true;
   await a();
  }
  assert.equal(f.agents.length,1);assert.ok(!existsSync(f.file));
 }
});
test('isolated checks have no Node host access, static mode is labeled and syntax errors fail',t=>{
 const f=fixture(t),plan=parse(request(generic)),files=plan.files;
 const path=join(f.root,files[0]);
 writeFileSync(path,'export function twice(n){return typeof process==="undefined" && typeof require==="undefined" && typeof fetch==="undefined" ? n*2 : null;}');
 assert.equal(evaluate(f.root,{files},plan).ok,true);
 assert.match(evaluate(f.root,{files},parse(request(normal))).detail,/untested/);
 writeFileSync(path,'export function twice( {');
 assert.equal(evaluate(f.root,{files},plan).ok,false);
});
test('tampered checkpoint cannot start a reviewer after restart',async t=>{
 const f=fixture(t),a=f.runner();
 await a();f.build();f.server.fail='testing';await assert.rejects(a());
 const m=join(f.dir,'v3.json'),meta=JSON.parse(readFileSync(m));
 meta.calls=0;writeFileSync(m,JSON.stringify(meta));
 await f.runner()();assert.equal(f.agents.length,1);assert.equal(f.server.last.phase,'blocked');
 assert.match(f.server.last.summary,/mismatch/);
});
test('a duplicate ID cannot restart a verified V3 job',t=>{
 const f=fixture(t),j=cycle(f.options);
 j.advance();assert.throws(()=>cycle(f.options),/already exists/);
 assert.equal(f.agents.length,1);
});
test('an unverified provider and failed preflight consume no model calls',t=>{
 const f=fixture(t);
 f.options.preflight=()=>({error:'account failed'});
 const j=cycle(f.options);j.advance();
 assert.equal(j.phase,'blocked');assert.equal(f.agents.length,0);
});
test('conflicting verdicts in one reply cannot cause more work',()=>{
 const d={sha256:'b'.repeat(64),files:['n.mjs']};
 const raw='{"sha256":"'+d.sha256+'","verdict":"escalate","verdict":"pass","summary":"ok","findings":[]}';
 assert.throws(()=>verdict(raw,d));
});
test('no progress after a review with a different digest',t=>{
 const f=fixture(t),j=cycle(f.options);
 j.advance();f.build();j.advance();j.advance();f.review();
 f.last().report=f.last().report.replace(f.last().b.sha256,'a'.repeat(64));
 j.advance();j.advance();assert.equal(j.phase,'blocked');assert.equal(f.agents.length,2);
});
