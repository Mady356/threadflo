// Offline. An in-process stand-in for the HQ worker API, an injected Mac dialog
// and an injected runner. No network, no real CLIs.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync,existsSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {execFileSync,spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';
import {planDigest,canonical,sha256} from './digest.mjs';
import {worker,packetPlan,plannedPlan,receipt,screened,Refuse,format,team,defaultTeam,openModels,notice,jobTitle,assign} from './worker.mjs';
import {backends} from './cloud.mjs';
import {planPrompt} from './planning.mjs';
import {assessPlan,assessPolicy,readAnswer,checkEvidence} from './judge.mjs';
import {stewardPlan,stewardPolicy,stewardReceiptFormat,stewards} from './steward.mjs';
import {ledger,components} from './ledger.mjs';
import {SITE_FEATURES} from './site.mjs';
import {coordinator} from './objective.mjs';
import {batch} from './batch.mjs';
import {verifier} from './checks.mjs';

const drill=readFileSync(new URL('./drill.txt',import.meta.url),'utf8');
const tiny=drill.split('\n---\n')[0];
const repository='https://github.com/Mady356/threadflo.git';
const base='1'.repeat(40);
const marker='SYNTHETIC-PATCH-BODY';
const packetFor=(objective,baseline=base,pinned=['module:inventory','module:purchase'])=>({goal:randomUUID(),
 spec:{objective,priority:'normal',baseline,repository,ref:baseline,policy:'offline-internal-v1',
  budget:{turns:0,turnMs:0,wallMs:0,reservePerTurn:0,reportedTokens:0},knowledgeDigest:'a'.repeat(64)},
 knowledge:{session:randomUUID(),version:1,pinned:{schemaVersion:1,repository:baseline,registry:1,components:pinned,decisions:[],findings:[],evidence:[],constraints:[],verification:[]},notes:[]}});
const wire=value=>JSON.parse(JSON.stringify(value));

// The server rules this client depends on, as lib/living-map/hq-worker.ts states them.
function hq(){
 const h={jobs:[],calls:[],down:false};
 const refuse=(code,status=409)=>Object.assign(Error(code),{code,status});
 h.queue=(packet,extra={})=>{
  const j={goal:packet.goal,fence:0,state:'queued',packet,control:null,plan:null,planSha256:null,approvedPlanSha256:null,held:false,parked:false,events:[],candidate:null,reason:null,...extra};
  h.jobs.push(j);return j;
 };
 h.approve=j=>{assert.ok(j.parked);j.approvedPlanSha256=j.planSha256};
 h.sent=route=>h.calls.filter(c=>c[0]===route).map(c=>c[1]);
 h.call=async(route,body)=>{
  h.calls.push([route,wire(body)]);
  if(h.down)throw Object.assign(Error('unreachable'),{status:0});
  if(route==='claim'){
   assert.equal(body.repository,repository);
   const j=h.jobs.find(x=>x.state==='queued'&&!body.approved||x.state==='awaiting_plan_approval'&&x.parked&&(x.force||x.approvedPlanSha256===x.planSha256));
   if(!j)return {job:null};
   j.fence++;j.held=true;j.parked=false;if(j.state==='queued')j.state='claimed';
   return wire({job:{goal:j.goal,fence:j.fence,state:j.state,packet:j.packet,control:j.control,plan:j.plan,planSha256:j.planSha256,approvedPlanSha256:j.approvedPlanSha256,leaseExpiresAt:'2030-01-01T00:00:00.000Z'}});
  }
  const j=h.jobs.find(x=>x.goal===body.goal&&x.fence===body.fence);
  const parked=j?.parked&&j.state==='awaiting_plan_approval';
  if(!j||!(j.held||parked))throw refuse('stale_claim');
  const view=()=>({state:j.state,parked:!j.held,control:j.control,planSha256:j.planSha256,approvedPlanSha256:j.approvedPlanSha256,leaseExpiresAt:null});
  if(route==='heartbeat')return view();
  if(route==='report'){
   const park=body.state==='awaiting_plan_approval';
   if(parked&&!park)throw refuse('stale_claim');
   let recorded=0;
   for(const e of body.events||[]){
    assert.ok(Number.isSafeInteger(e.seq)&&/^[a-z][a-z0-9_.-]{0,63}$/.test(e.kind));
    assert.ok(JSON.stringify(e.details??{}).length<=4096);
    if(e.kind==='mac_approved'){
     assert.ok(['planSha256','planSha256,automatic'].includes(Object.keys(e.details).join())&&e.details.automatic!==false);
     if(parked)throw refuse('stale_claim');
     if(e.details.planSha256!==j.planSha256)throw refuse('stale_plan');
    }
    if(!j.events.some(x=>x.fence===j.fence&&x.seq===e.seq)){j.events.push({...wire(e),fence:j.fence});recorded++}
   }
   if(body.state===undefined)return {state:j.state,recorded};
   const next=body.state,acknowledged=j.control==='pause'?'paused':j.control==='cancel'?'cancelled':null;
   if(next!=='failed'&&next!==acknowledged&&(acknowledged||['paused','cancelled'].includes(next)))throw refuse(acknowledged?'control_pending':'invalid_transition');
   if(next==='running'){
    if(!['claimed','awaiting_plan_approval'].includes(j.state))throw refuse('invalid_transition');
    if(!j.planSha256||j.planSha256!==j.approvedPlanSha256)throw refuse('approval_required');
    if(!j.events.some(e=>e.fence===j.fence&&e.kind==='mac_approved'&&e.details.planSha256===j.planSha256))throw refuse('mac_approval_required');
   }
   if(next==='failed'){assert.match(body.reason,/^[a-z][a-z0-9_]{0,63}$/);j.reason=body.reason}
   if(park){
    const text=JSON.stringify(body.plan);
    if(text.length>16000)throw refuse('invalid_command',400);
    const d=planDigest(j.packet.spec,JSON.parse(text));
    if(d!==j.approvedPlanSha256)j.approvedPlanSha256=null;
    Object.assign(j,{plan:JSON.parse(text),planSha256:d,held:false,parked:true,state:next});
    return {state:next,recorded,parked:true,planSha256:h.wrongDigest?'0'.repeat(64):d};
   }
   j.state=next;
   if(['paused','cancelled','failed'].includes(next)){j.held=false;j.control=null}
   return {state:next,recorded};
  }
  if(route==='result'){
   assert.deepEqual(Object.keys(body.candidate).sort(),['artifactSha256','receipt','verdict','verificationKey']);
   if(!['running','candidate_ready'].includes(j.state))throw refuse('invalid_transition');
   if(j.control)throw refuse('control_pending');
   assert.ok(JSON.stringify(body.candidate.receipt).length<=16000);
   Object.assign(j,{state:'awaiting_delivery',candidate:wire(body.candidate),held:false});
   return {state:'awaiting_delivery'};
  }
  throw refuse('not_found',404);
 };
 return h;
}

// A Mac with an injected runner. The runner stands in for objectives.prepare/start.
function mac(t,h,options={}){
 const top=mkdtempSync(join(tmpdir(),'hq worker ')),dir=join(top,'private'),root=join(top,'sessions');
 mkdirSync(dir);mkdirSync(root);
 t.after(()=>rmSync(top,{recursive:true,force:true}));
 const m={dir,root,clock:1_000_000,prepared:[],starts:[],stops:0,dialogs:[],answer:true,states:[],beats:3,complete:true,revision:base,
  receipts:{claude:{status:'Passed'},codex:{status:'Passed'}},planned:[],routings:[]};
 m.objectives={
  async prepare(text,planId,routing){m.prepared.push(text);m.routings.push(routing);return {token:randomUUID(),preview:'PREVIEW '+text.split('\n')[1],jobs:components(text).map(component=>({id:randomUUID(),component,request:'REQUEST '+component})),count:text.split('\n---\n').length}},
  defer(){},
  stop(){m.stops++},
  async start(token,repairs,run){
   m.starts.push({token,repairs,run});
   const id=randomUUID(),session=randomUUID();
   // Like the real runner, which saves what ran and returns it when a run stops early.
   const stopped=()=>{
    if(m.ran){mkdirSync(join(root,'objective-'+id));writeFileSync(join(root,'objective-'+id,'objective.json'),JSON.stringify({id,status:'Stopped',plan:{base,groups:m.ran.groups},runs:m.ran.runs}))}
    return {complete:false,id,message:'Stopped · A shared check stopped the objective.',...m.why,starts:2};
   };
   try{for(let i=0;i<m.beats;i++){m.clock+=25000;await m.during?.(i);await run.heartbeat({})}}
   catch(e){if(!m.ran)throw e;return stopped()}
   if(!m.complete)return stopped();
   const patch='diff --git a/hq-checks/a.mjs b/hq-checks/a.mjs\n+'+marker+'\n',place=join(root,session,'task-1','round-0');
   mkdirSync(place,{recursive:true});writeFileSync(join(place,'draft.patch'),patch);
   mkdirSync(join(root,'objective-'+id));
   // m.ran: the groups and per-start ledgers the real runner saves, for the usage summary.
   writeFileSync(join(root,'objective-'+id,'objective.json'),JSON.stringify({id,status:'Founder review',plan:{base,...(m.ran?{groups:m.ran.groups}:{})},combined:{tree:'c'.repeat(40)},...(m.ran?{runs:m.ran.runs}:{})}));
   m.evidence=[{session,component:'module:inventory',state:'review',cases:m.cases??3,staticOnly:m.staticOnly??0,rounds:[{task:1,round:0,files:['hq-checks/a.mjs'],builder:'claude',reviewer:'codex',verdict:'pass',tests:'passed',sha256:sha256(patch)}]}];
   return {complete:true,id,message:'Founder review',starts:2};
  }};
 m.make=()=>worker({dir,root,repository,call:h.call,objectives:m.objectives,
  confirm:async request=>{m.dialogs.push(request);return typeof m.answer==='function'?m.answer(request):m.answer},
  local:{revision:()=>m.revision,hasSpace:()=>true},receipts:()=>m.receipts,evidence:()=>m.evidence,
  notify:s=>m.states.push(s),now:()=>m.clock,pause:async ms=>{m.clock+=ms},parkedMs:60000,confirmMs:5000,
  // The planner stands in for the read-only planning start. m.plan answers it.
  planner:async(request,context)=>{m.planned.push(request);return m.plan?m.plan(request,context):{error:'No planner on this stand-in Mac'}},...options});
 m.w=m.make();
 // claim and plan, founder approval in HQ, then the parked wait notices it.
 m.through=async(j,approve=true)=>{
  await m.w.tick();
  if(approve)h.approve(j);
  m.clock+=61000;
  return m.w.tick();
 };
 return m;
}

test('the digest equals every documented vector',()=>{
 const vectors=JSON.parse(readFileSync(new URL('../scripts/fixtures/hq-worker-digest-vectors.json',import.meta.url),'utf8'));
 assert.ok(vectors.length>=6);
 for(const {name,spec,plan,canonical:text,sha256:expected} of vectors){
  assert.equal(canonical(spec,plan),text,name);
  assert.equal(planDigest(spec,plan),expected,name);
 }
 assert.notEqual(vectors[0].sha256,vectors[1].sha256);
});

test('a packet maps to a plan only when its objective is a V5 objective inside the pinned scope',()=>{
 const env={base,repository};
 const plan=packetPlan(packetFor(drill),env);
 assert.equal(plan.format,format);
 assert.equal(plan.objective,drill);
 assert.deepEqual(plan.tasks.map(t=>t.files[0]),['hq-checks/available-v5.mjs','hq-checks/reserved-v5.mjs','hq-checks/pending-v5.mjs']);
 assert.deepEqual(plan.tasks.map(t=>[t.component,t.builder,t.reviewer]),[['module:inventory','claude','codex'],['module:inventory','codex','claude'],['module:purchase','claude','codex']]);
 assert.deepEqual(plan.limits,{sessions:'2',tasks:'3',starts:'6',maxStarts:'18',corrections:'2',minutes:'45'});
 // Deterministic, and JSON-safe strings only, so the digest survives the round trip.
 assert.deepEqual(wire(plan),packetPlan(packetFor(drill),env));
 assert.ok(!/:\d|:true|:false|:null/.test(JSON.stringify(plan).replace(/"(?:[^"\\]|\\.)*"/g,'""')));
 const reason=(packet,e=env)=>{try{packetPlan(packet,e)}catch(x){assert.ok(x instanceof Refuse);return x.reason}return 'accepted'};
 assert.equal(reason(packetFor('Make inventory search faster for merchants.')),'packet_unsupported');
 assert.equal(reason(packetFor(drill,'2'.repeat(40))),'baseline_mismatch');
 assert.equal(reason({...packetFor(drill),spec:{...packetFor(drill).spec,repository:'https://example.com/other.git'}}),'repository_mismatch');
 assert.equal(reason(packetFor(drill,base,['module:inventory'])),'component_out_of_scope');
 assert.equal(reason({...packetFor(drill),knowledge:{session:randomUUID()}}),'component_out_of_scope');
 assert.equal(reason(packetFor(drill.replace('available-v5.mjs','.env'))),'objective_rejected');
 assert.equal(reason(packetFor(drill.replace('Checks:','Checks: npm test\n'))),'objective_rejected');
 assert.equal(reason({goal:randomUUID()}),'packet_invalid');
});

test('happy path: founder approval in HQ, then the same digest confirmed on the Mac, then one run',async t=>{
 const h=hq(),m=mac(t,h),j=h.queue(packetFor(drill));
 assert.match(await m.w.tick(),/waiting for a founder/);
 assert.equal(j.state,'awaiting_plan_approval');assert.equal(j.parked,true);
 assert.equal(j.planSha256,planDigest(j.packet.spec,j.plan));
 assert.equal(m.starts.length,0);assert.equal(m.dialogs.length,0);
 h.approve(j);m.clock+=61000;
 assert.match(await m.w.tick(),/result recorded/);
 const [dialog]=m.dialogs;
 assert.equal(dialog.planSha256,j.planSha256);assert.equal(dialog.goal,j.goal);
 assert.deepEqual(dialog.plan,j.plan);
 assert.deepEqual(dialog.files,['hq-checks/available-v5.mjs','hq-checks/reserved-v5.mjs','hq-checks/pending-v5.mjs']);
 assert.equal(dialog.limits.maxStarts,'18');
 assert.equal(m.starts.length,1);assert.equal(m.starts[0].repairs,true);assert.equal(m.starts[0].run.maxRepairs,2);
 assert.equal(j.state,'awaiting_delivery');assert.equal(j.fence,2);
 // mac_approved is its own report under the new fence, recorded, and comes before running.
 const reports=h.sent('report').filter(r=>r.fence===2);
 assert.deepEqual(reports[0].events.map(e=>[e.kind,e.details]),[['mac_approved',{planSha256:j.planSha256}]]);
 assert.equal(reports[0].state,undefined);assert.equal(reports[1].state,'running');
 const seqs=j.events.filter(e=>e.fence===2).map(e=>e.seq);
 assert.equal(new Set(seqs).size,seqs.length);
 // Heartbeats at least every 30 s while the run holds the lease.
 assert.ok(h.sent('heartbeat').filter(b=>b.fence===2).length>=m.beats);
 const c=j.candidate;
 assert.equal(c.verdict,'ready');assert.match(c.artifactSha256,/^[0-9a-f]{64}$/);assert.match(c.verificationKey,/^[0-9a-f]{64}$/);
 assert.equal(c.artifactSha256,c.receipt.patches[0].sha256);
 assert.equal(c.receipt.planSha256,j.planSha256);
 assert.match(c.receipt.patches[0].path,/^~\/Threadflo-HQ-sessions\/[0-9a-f-]{36}\/task-1\/round-0\/draft\.patch$/);
 assert.equal(c.receipt.tests.cases,3);
 assert.equal(existsSync(join(m.dir,'worker-job.json')),false);
 assert.equal(m.w.phase,'idle');
 // A founder's own V5 objective is never sent to a planner.
 assert.equal(m.planned.length,0);assert.equal(j.plan.origin,undefined);
});

test('nothing runs while the founder has not approved in HQ',async t=>{
 const h=hq(),m=mac(t,h),j=h.queue(packetFor(drill));
 await m.w.tick();
 for(let i=0;i<5;i++){m.clock+=61000;assert.match(await m.w.tick(),/waiting for a founder/)}
 assert.equal(m.dialogs.length,0);assert.equal(m.starts.length,0);assert.equal(j.fence,1);
 // It only asks for work a founder already approved, and there is none.
 assert.equal(h.sent('claim').length,6);assert.ok(h.sent('claim').slice(1).every(c=>c.approved===true));
 // The server refuses a run without the founder approval, and without this Mac's own confirmation.
 const k=h.queue(packetFor(tiny)),held=(await h.call('claim',{repository})).job;
 await assert.rejects(h.call('report',{goal:k.goal,fence:held.fence,state:'running'}),{code:'approval_required'});
});

test('a digest that does not match the local recompute refuses before any dialog',async t=>{
 const cases={
  plan:j=>{j.plan={...j.plan,objective:j.plan.objective.replace('available','anything')}},
  reordered:j=>{const {format:f,...rest}=j.plan;j.plan={...rest,format:f}},
  spec:j=>{j.packet={...j.packet,spec:{...j.packet.spec,priority:'high'}}},
  approved:j=>{j.approvedPlanSha256='0'.repeat(64)},
  unapproved:j=>{j.approvedPlanSha256=null},
  both:j=>{j.planSha256=j.approvedPlanSha256='f'.repeat(64)}};
 for(const [name,tamper] of Object.entries(cases)){
  // A faulty or hostile HQ hands this Mac an "approved" plan its digests do not cover.
  const h=hq(),m=mac(t,h),p=packetFor(tiny),plan=packetPlan(p,{base,repository}),d=planDigest(p.spec,plan);
  const j=h.queue(p,{state:'awaiting_plan_approval',parked:true,force:true,plan,planSha256:d,approvedPlanSha256:d});
  tamper(j);
  assert.match(await m.w.tick(),/digest mismatch/,name);
  assert.equal(j.state,'failed',name);assert.equal(j.reason,'digest_mismatch',name);
  assert.equal(m.dialogs.length,0,name);assert.equal(m.starts.length,0,name);assert.equal(m.prepared.length,0,name);
  assert.equal(j.events.some(e=>e.kind==='mac_approved'),false,name);
 }
 // A plan replaced while this Mac waited is not the plan it proposed: the wait ends.
 const h=hq(),m=mac(t,h),j=h.queue(packetFor(tiny));
 await m.w.tick();h.approve(j);j.planSha256=j.approvedPlanSha256='e'.repeat(64);
 m.clock+=61000;
 assert.match(await m.w.tick(),/no longer waiting/);
 assert.equal(m.dialogs.length,0);
});

test('a plan the server hashed differently is not waited on',async t=>{
 const h=hq(),m=mac(t,h);h.queue(packetFor(tiny));h.wrongDigest=true;
 assert.match(await m.w.tick(),/digest mismatch/);
 assert.equal(m.w.phase,'idle');
});

test('an approved plan that this checkout no longer derives is refused',async t=>{
 const h=hq(),m=mac(t,h),j=h.queue(packetFor(tiny));
 await m.w.tick();h.approve(j);
 m.revision='3'.repeat(40);m.clock+=61000;
 await m.w.tick();
 assert.equal(j.reason,'baseline_mismatch');assert.equal(m.dialogs.length,0);assert.equal(m.starts.length,0);
 // Same digest, but a plan this Mac would not derive from the packet.
 const g=hq(),n=mac(t,g),k=g.queue(packetFor(tiny));
 await n.w.tick();
 k.plan={...k.plan,limits:{...k.plan.limits,maxStarts:'99'}};k.planSha256=planDigest(k.packet.spec,k.plan);g.approve(k);
 n.clock+=61000;
 assert.match(await n.w.tick(),/no longer waiting/);
 await n.w.tick();
 assert.equal(k.reason,'plan_mismatch');assert.equal(n.dialogs.length,0);assert.equal(n.starts.length,0);
});

test('a no, a closed dialog or a timeout on the Mac fails the job and runs nothing',async t=>{
 for(const answer of [false,undefined,'yes',()=>{throw Error('closed')},()=>new Promise(()=>{})]){
  const h=hq(),m=mac(t,h),j=h.queue(packetFor(tiny));
  m.answer=answer;
  assert.match(await m.through(j),/mac declined/);
  assert.equal(j.state,'failed');assert.equal(j.reason,'mac_declined');
  assert.equal(m.dialogs.length,1);assert.equal(m.starts.length,0);
  assert.equal(j.events.some(e=>e.kind==='mac_approved'),false);
  assert.equal(h.sent('report').some(r=>r.state==='running'),false);
 }
});

test('a stale claim stops at once and nothing more is reported',async t=>{
 const h=hq(),m=mac(t,h),j=h.queue(packetFor(tiny));
 m.during=i=>{if(i===1){j.fence=9;j.held=false}};
 assert.match(await m.through(j),/claim lost/);
 assert.equal(m.stops,1);
 const after=h.calls.slice(h.calls.findLastIndex(c=>c[0]==='heartbeat')+1);
 assert.deepEqual(after,[]);
 assert.equal(h.sent('result').length,0);assert.equal(m.w.phase,'idle');
 // Lost while the dialog was open: the dialog closes as a no and nothing is reported.
 const g=hq(),n=mac(t,g),k=g.queue(packetFor(tiny));
 let closed=false;
 n.make=()=>worker({dir:n.dir,root:n.root,repository,call:g.call,objectives:n.objectives,local:{revision:()=>base,hasSpace:()=>true},receipts:()=>n.receipts,
  now:()=>n.clock,pause:async ms=>{n.clock+=ms*30},confirmMs:600000,
  confirm:(request,signal)=>new Promise(()=>{signal.addEventListener('abort',()=>{closed=true});k.fence=7;k.held=false})});
 n.w=n.make();
 assert.match(await n.through(k),/claim lost/);
 assert.equal(closed,true);assert.equal(n.starts.length,0);
 assert.equal(g.sent('report').filter(r=>r.fence===2).length,0);
});

test('a founder pause or cancel stops the run and is acknowledged',async t=>{
 for(const [control,state] of [['pause','paused'],['cancel','cancelled']]){
  const h=hq(),m=mac(t,h),j=h.queue(packetFor(tiny));
  m.during=i=>{if(i===1)j.control=control};
  assert.match(await m.through(j),new RegExp(state+' by a founder'));
  assert.equal(m.stops,1);assert.equal(j.state,state);assert.equal(j.control,null);
  assert.equal(h.sent('result').length,0);
  assert.equal(h.sent('report').at(-1).state,state);
 }
 // Already requested when the job is claimed: acknowledged before any planning.
 const h=hq(),m=mac(t,h),j=h.queue(packetFor(tiny),{control:'cancel'});
 await m.w.tick();
 assert.equal(j.state,'cancelled');assert.equal(m.prepared.length,0);
 // Requested while the dialog is open: acknowledged, nothing runs.
 const g=hq(),n=mac(t,g,{confirmMs:600000}),k=g.queue(packetFor(tiny));
 n.answer=()=>{k.control='pause';return new Promise(()=>{})};
 await n.through(k);
 assert.equal(k.state,'paused');assert.equal(n.starts.length,0);
});

test('the parked wait survives long gaps and a restart, and polls at a low rate',async t=>{
 const h=hq(),m=mac(t,h),j=h.queue(packetFor(tiny));
 await m.w.tick();
 for(let i=0;i<20;i++){m.clock+=1000;await m.w.tick()}
 assert.equal(h.sent('heartbeat').length,0);
 // Asleep for nine hours, HQ unreachable on wake, then a new process.
 m.clock+=9*3600000;h.down=true;
 await assert.rejects(m.w.tick());
 h.down=false;m.w=m.make();
 assert.equal(m.w.phase,'waiting');
 assert.match(await m.w.tick(),/waiting for a founder/);
 assert.equal(h.sent('heartbeat').length,2);
 m.clock+=30*3600000;h.approve(j);
 assert.match(await m.w.tick(),/result recorded/);
 assert.equal(j.state,'awaiting_delivery');assert.equal(m.starts.length,1);
 // Paused or cancelled while parked: the wait ends quietly. Nothing ran, nothing is reported.
 const g=hq(),n=mac(t,g),k=g.queue(packetFor(tiny));
 await n.w.tick();k.state='paused';n.clock+=61000;
 assert.match(await n.w.tick(),/no longer waiting/);
 assert.equal(n.w.phase,'idle');assert.equal(n.starts.length,0);
 // Resumed and approved later: the claim alone carries everything needed.
 k.state='awaiting_plan_approval';g.approve(k);
 assert.match(await n.w.tick(),/result recorded/);
});

test('no patch text, path on this Mac or secret reaches HQ in a result or an event',async t=>{
 const h=hq(),m=mac(t,h),j=h.queue(packetFor(tiny));
 const w=m.make();m.w=w;
 m.during=()=>{w.progress('V5 · 1/1 · 1/3 done');m.clock+=20000;w.progress('reading /Users/founder/repo');m.clock+=20000;w.progress('token sk-'+'a'.repeat(30));m.clock+=20000;w.progress('x'.repeat(900))};
 await m.through(j);
 await new Promise(r=>setImmediate(r));
 assert.equal(j.state,'awaiting_delivery');
 const sent=JSON.stringify(h.calls);
 assert.ok(readFileSync(join(m.root,j.candidate.receipt.patches[0].session,'task-1','round-0','draft.patch'),'utf8').includes(marker));
 assert.ok(!sent.includes(marker));assert.ok(!sent.includes('diff --git'));
 assert.ok(!sent.includes(m.root)&&!sent.includes('/Users/')&&!sent.includes('sk-aaaa'));
 assert.equal(Object.hasOwn(j.candidate.receipt.patches[0],'patch'),false);
 const progress=j.events.filter(e=>e.kind==='progress');
 assert.ok(progress.length>=1);
 assert.ok(progress.every(e=>e.details.text.length<=160));
 // A file name that trips HQ's screen is withheld, not sent.
 m.evidence[0].rounds[0].files=['app/home/page.ts'];
 const r=receipt({root:m.root,id:j.candidate.receipt.objective,spec:j.packet.spec,planSha256:j.planSha256,evidence:()=>m.evidence});
 assert.match(r.receipt.patches[0].files[0],/^withheld [0-9a-f]{12}$/);
 assert.equal(screened('ok\u202e text'),'ok  text');assert.equal(screened('mail someone@example.invalid'),'');
});

test('static-only work asks for human review, and an incomplete run records no result',async t=>{
 const h=hq(),m=mac(t,h),j=h.queue(packetFor(tiny));
 m.cases=0;m.staticOnly=1;await m.through(j);
 assert.equal(j.candidate.verdict,'human_review');
 const g=hq(),n=mac(t,g),k=g.queue(packetFor(tiny));
 n.complete=false;
 assert.match(await n.through(k),/run incomplete/);
 assert.equal(k.state,'failed');assert.equal(k.reason,'run_incomplete');assert.equal(g.sent('result').length,0);
});

test('a plan nobody approved does not hold up one a founder did, and is still run once it is approved',async t=>{
 // 24 December 2026: the same task was sent twice. The Mac waited on the copy nobody approved.
 const h=hq(),m=mac(t,h),copy=h.queue(packetFor(prose));
 answer(m,drill);
 await m.w.tick();assert.equal(copy.parked,true);
 // Another job of this Mac, planned earlier and approved now.
 const p=packetFor(tiny),plan=packetPlan(p,{base,repository}),d=planDigest(p.spec,plan),other=h.queue(p,{state:'awaiting_plan_approval',parked:true,plan,planSha256:d});
 m.clock+=61000;assert.match(await m.w.tick(),/waiting for a founder/);
 h.approve(other);m.clock+=61000;
 assert.match(await m.w.tick(),/result recorded/);assert.equal(other.state,'awaiting_delivery');
 // The first plan kept its text, so nobody plans it again.
 assert.equal(copy.state,'awaiting_plan_approval');assert.equal(copy.parked,true);
 h.approve(copy);m.clock+=61000;
 assert.match(await m.w.tick(),/result recorded/);assert.equal(copy.state,'awaiting_delivery');assert.equal(m.planned.length,1);
});

test('one job at a time, and no claim while this Mac is not ready',async t=>{
 const h=hq(),m=mac(t,h),a=h.queue(packetFor(tiny)),b=h.queue(packetFor(drill));
 await m.w.tick();
 for(let i=0;i<3;i++){m.clock+=61000;await m.w.tick()}
 assert.equal(b.state,'queued');assert.ok(h.sent('claim').slice(1).every(c=>c.approved===true));
 const both=[];
 m.during=async()=>{both.push(await m.w.tick())};
 h.approve(a);m.clock+=61000;await m.w.tick();
 assert.ok(both.length&&both.every(s=>s==='HQ job · busy'));
 assert.equal(b.state,'queued');
 for(const unready of [m=>{m.receipts={claude:{status:'Passed'}}},m=>{m.revision='';},m=>{m.blocked=true}]){
  const g=hq(),n=mac(t,g,{pending:()=>n.blocked===true});g.queue(packetFor(tiny));
  unready(n);
  assert.match(await n.w.tick(),/HQ jobs paused/);assert.equal(g.calls.length,0);
 }
});

test('HQ unreachable during a run stops it: no work continues that cannot be reported',async t=>{
 const h=hq(),m=mac(t,h),j=h.queue(packetFor(tiny));
 m.beats=6;m.during=i=>{if(i===1)h.down=true};
 await m.through(j);
 assert.equal(m.stops,1);assert.equal(h.sent('result').length,0);assert.equal(m.w.phase,'idle');
});

test('a run interrupted by a restart is reported failed and never resumed',async t=>{
 const h=hq(),m=mac(t,h),j=h.queue(packetFor(tiny));
 m.objectives.start=()=>new Promise(()=>{});
 void m.through(j);
 for(let i=0;i<50&&m.w.phase!=='running';i++)await new Promise(r=>setImmediate(r));
 assert.equal(m.w.phase,'running');
 const again=mac(t,h);rmSync(again.dir,{recursive:true});again.dir=m.dir;
 const w=worker({dir:m.dir,root:m.root,repository,call:h.call,objectives:again.objectives,confirm:async()=>true,local:{revision:()=>base,hasSpace:()=>true},receipts:()=>m.receipts,now:()=>m.clock});
 await w.tick();
 assert.equal(j.state,'failed');assert.equal(j.reason,'interrupted');assert.equal(again.starts.length,0);
});

// Server-supplied work in any of the retired shapes cannot start a run.
const legacy={plain:'synthetic request',v2:'HQ V2: draft\nsynthetic request',v2review:'HQ V2: review with codex\nsynthetic request',
 v3:'HQ V3: review with codex\nFiles: hq-checks/x.mjs\nChecks: static\nsynthetic request',v3drill:'HQ V3: receipt drill with codex',
 v4:'HQ V4: batch\nGoal: synthetic request\nFiles: hq-checks/x.mjs\nChecks: static',v4investigate:'HQ V4: investigate\nGoal: synthetic request\nFiles: hq-checks/x.mjs\nChecks: static',
 v5component:'HQ V5: component\nGoal: synthetic request\nFiles: hq-checks/x.mjs\nChecks: static',v1:'HQ V1 · Mac verification only. If claimed elsewhere, report blocked. Do not inspect files, run commands or start any other work.'};
test('a plain, V2, V3 or V4 request from the server cannot start a run',async t=>{
 for(const [name,text] of Object.entries(legacy)){
  // Plain prose goes to the read-only planner (none on this stand-in Mac). Retired formats never do.
  const prose=name==='plain';
  const h=hq(),m=mac(t,h),j=h.queue(packetFor(text));
  await m.w.tick();
  assert.equal(j.state,'failed',name);assert.equal(j.reason,prose?'planning_failed':'packet_unsupported',name);
  assert.equal(m.prepared.length,0,name);assert.equal(m.starts.length,0,name);assert.equal(m.dialogs.length,0,name);
  // Even carrying a founder-approved digest, a retired shape is refused before the dialog.
  const g=hq(),n=mac(t,g),plan={format,objective:text,tasks:[]},p=packetFor(text);
  const k=g.queue(p,{state:'awaiting_plan_approval',parked:true,plan,planSha256:planDigest(p.spec,plan),approvedPlanSha256:planDigest(p.spec,plan)});
  await n.w.tick();
  assert.equal(k.reason,prose?'plan_unavailable':'packet_unsupported',name);assert.equal(n.starts.length,0,name);assert.equal(n.dialogs.length,0,name);
 }
 // Replies in the retired site's shapes are not work at all.
 for(const reply of [{rows:[{id:randomUUID(),provider:'claude'}]},{request:{id:randomUUID(),goal:'x',component:'module:sales'}},{selected:{id:randomUUID(),text:drill}},{}]){
  const h=hq(),m=mac(t,h);h.call=async()=>reply;
  assert.equal(await m.w.tick(),'Waiting for HQ jobs');
  assert.equal(m.starts.length,0);assert.equal(m.prepared.length,0);
 }
 const sources=Object.fromEntries(['service.mjs','agents.mjs','worker.mjs'].map(f=>[f,readFileSync(new URL(f,import.meta.url),'utf8')]));
 assert.equal(SITE_FEATURES,false);
 assert.equal(existsSync(new URL('queue.mjs',import.meta.url)),false);assert.equal(existsSync(new URL('flow.mjs',import.meta.url)),false);
 for(const gone of ["op:'pickup'",'handoffs','cancelV3','msg.v3','msg.enabled','local.work(','./queue.mjs','./flow.mjs'])assert.ok(!sources['service.mjs'].includes(gone),gone);
 assert.ok(sources['agents.mjs'].includes("if(options?.plan?.v4!==true)throw Error('Unsupported request')"));
 assert.ok(sources['agents.mjs'].includes('if(step?.v4!==true||'));
});

test('the local ledger answers verification and objective sessions without a site',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'hq ledger '));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 let clock=Date.now();
 const file=join(dir,'local-sessions.json'),l=ledger({file,now:()=>clock}),runs=[];
 const v=verifier({dir,call:l.call,preflight:()=>({base,cli:'1.2.3'}),now:()=>clock,run:async(p,prompt)=>{
  runs.push(p);const [o,r,b]=prompt.match(/ordered (\d+) caps, received (\d+) and returned (\d+)/).slice(1).map(Number);
  return {text:prompt.match(/line (\w+)/)[1]+' AVAILABLE='+(r-b)+' PENDING='+(o-r)};
 }});
 assert.equal(await v.start('claude',randomUUID()),'Passed');
 assert.equal(await v.start('codex',randomUUID()),'Passed');
 assert.deepEqual(runs,['claude','codex']);
 assert.equal(v.last().claude.status,'Passed');
 assert.deepEqual((await l.call({op:'pickup'})).rows,[]);
 // Objective sessions: exact brief, one claim, readback, and no reuse.
 l.expect(components(drill));
 assert.deepEqual((await l.call({op:'ratings'})).map(r=>r.component),['module:inventory','module:purchase']);
 const id=randomUUID(),claim=randomUUID(),request='HQ V5: component\nGoal: x';
 await l.call({op:'brief',id,component:'module:inventory',provider:'claude',request});
 await assert.rejects(l.call({op:'brief',id,component:'module:inventory',provider:'claude',request}),{status:409});
 assert.deepEqual((await l.call({op:'records',component:'module:inventory',objectiveCheck:true})).sessions,[{state:'assigned',phase:'queued'}]);
 assert.equal((await l.call({op:'claim',id,claim,provider:'claude'})).instructions,request);
 await assert.rejects(l.call({op:'claim',id,claim:randomUUID(),provider:'claude'}),{status:409});
 await assert.rejects(l.call({op:'progress',id,claim:randomUUID(),phase:'testing',summary:''}),{status:409});
 assert.deepEqual(await l.call({op:'progress',id,claim,phase:'testing',summary:''}),{id,phase:'testing'});
 assert.equal((await l.call({op:'progress',id,claim,phase:'review',summary:'done'})).state,'review');
 const again=ledger({file,now:()=>clock});
 assert.deepEqual((await again.call({op:'records',component:'module:inventory',dependency:true,checkId:id})).sessions,[{id,state:'review',agent:'mac',phase:'review',provider:'claude',result:'done',request}]);
 // An assignment left open by a crash stops blocking its component after a day.
 const open=randomUUID();await again.call({op:'brief',id:open,component:'module:purchase',provider:'claude',request});
 clock+=86400001;
 assert.deepEqual((await again.call({op:'records',component:'module:purchase',objectiveCheck:true})).sessions,[{state:'assigned',phase:'expired'}]);
 await assert.rejects(again.call({op:'macSync'}),{status:403});
});

// The whole path through the app's real planner, runner, checks and saved evidence, with
// fake agent processes. Needs the local check engine (bash build-engine.sh).
const engine=existsSync(new URL('./hq-engine',import.meta.url));
test('both approvals through the real objective runner, with a local receipt',{skip:!engine&&'hq-engine not built'},async t=>{
 const top=mkdtempSync(join(tmpdir(),'hq worker run ')),repo=join(top,'repo'),dir=join(top,'private'),root=join(top,'sessions');
 for(const d of [repo,dir,root])mkdirSync(d);
 t.after(()=>rmSync(top,{recursive:true,force:true}));
 const git=(...args)=>execFileSync('git',args,{cwd:repo,env:{PATH:process.env.PATH,HOME:top},encoding:'utf8'}).trim();
 git('init','-q','-b','main');writeFileSync(join(repo,'README.md'),'fixture');
 git('add','.');git('-c','user.name=Test','-c','user.email=test@example.invalid','commit','-qm','fixture');
 const head=git('rev-parse','HEAD'),starts=[],receipts={claude:{status:'Passed'},codex:{status:'Passed'}};
 let stamp=Date.now();
 const local={revision:()=>head,hasSpace:()=>true,probe:()=>({claude:'ready',codex:'ready'}),
  linked:(brief,b,options)=>batch({...options,brief,base:b,repo,root,revision:local.revision,preflight:()=>({base:b,cli:'fake'}),stop(j){j.stopped=true},now:()=>stamp,
   launch(b2,v,step){const j={b:b2,step,phase:'working',spawned:stamp,usage:{input:10,output:3}};starts.push(j);return j}})};
 const wait=async()=>{
  stamp+=300;
  for(const j of starts.filter(x=>x.phase==='working')){
   const {b,step}=j;j.exited=stamp;j.phase='review';
   if(step.review){j.report=JSON.stringify({sha256:b.sha256,verdict:'pass',summary:'Checked the file',findings:[]});continue}
   mkdirSync(join(step.dest,'hq-checks'),{recursive:true});
   writeFileSync(join(step.dest,b.allowedFiles[0]),'export function '+b.checks.fn+'(a,b){return a-b}\n');
   j.report='CHANGED\nCompleted.';
  }
 };
 const sessions=ledger({file:join(dir,'local-sessions.json'),now:()=>stamp});
 const objectives=coordinator({dir,repo,root,call:sessions.call,local,receipts:()=>receipts,notify:()=>{},now:()=>stamp,wait});
 const h=hq(),dialogs=[],j=h.queue(packetFor(drill,head));
 const w=worker({dir,root,repository,call:h.call,objectives,local,receipts:()=>receipts,allow:list=>sessions.expect(list),now:()=>stamp,
  pause:async ms=>{stamp+=ms},confirm:async request=>{dialogs.push(request);return true}});
 await w.tick();
 assert.equal(j.state,'awaiting_plan_approval');assert.equal(starts.length,0);
 h.approve(j);stamp+=61000;
 assert.match(await w.tick(),/result recorded/);
 assert.equal(starts.length,6);assert.equal(dialogs.length,1);
 assert.match(dialogs[0].preview,/2 HQ sessions · 3 tasks/);
 assert.equal(dialogs[0].requests.length,2);
 const c=j.candidate;
 assert.equal(c.verdict,'ready');assert.equal(c.receipt.tests.cases,9);assert.equal(c.receipt.patches.length,3);
 const bytes=c.receipt.patches.map(p=>readFileSync(join(root,p.path.replace('~/Threadflo-HQ-sessions/',''))));
 assert.equal(c.artifactSha256,sha256(Buffer.concat(bytes)));
 assert.deepEqual(c.receipt.patches.map(p=>p.sha256),bytes.map(b=>sha256(b)));
 assert.ok(!JSON.stringify(h.calls).includes('export function'));
 assert.equal(git('status','--porcelain'),'');
 assert.ok(readdirSync(root).some(f=>f.startsWith('objective-')));
 // Usage, from the real runner's own ledger: three tasks across two components, a builder and a reviewer each.
 const u=c.receipt.usage;
 assert.deepEqual(u.rows.map(r=>[r.task,r.role,r.provider,r.tier,r.starts,r.input,r.output,r.reported]),[
  [1,'builder','claude','subscription',1,10,3,1],[1,'reviewer','codex','subscription',1,10,3,1],[2,'builder','codex','subscription',1,10,3,1],
  [2,'reviewer','claude','subscription',1,10,3,1],[3,'builder','claude','subscription',1,10,3,1],[3,'reviewer','codex','subscription',1,10,3,1]]);
 assert.deepEqual(u.totals,{starts:6,seconds:u.totals.seconds,input:60,output:18,reported:6});
 assert.deepEqual(j.events.filter(e=>e.kind==='usage').map(e=>e.details),[u]);
 // The same objective cannot be run twice on this commit, even if HQ queues it again.
 const k=h.queue(packetFor(drill,head));
 await w.tick();
 assert.equal(k.state,'failed');assert.equal(k.reason,'preflight_failed');assert.equal(starts.length,6);
});

// The real service process, a fresh fixture checkout and simulated CLIs that record any
// attempt to do work. Messages and replies in every retired shape start nothing.
test('service pipe: retired grants and server-supplied requests never reach a CLI',{timeout:60000},async t=>{
 const home=mkdtempSync(join(tmpdir(),'hq service-'));
 const env={HOME:home,PATH:home+':'+process.env.PATH,HQ_BRANCH:'fixture'};
 const git=(...args)=>execFileSync('git',args,{cwd:home,env,encoding:'utf8'}).trim();
 git('init','-q','-b','fixture');git('remote','add','origin',repository);
 writeFileSync(join(home,'example.txt'),'base');
 git('add','example.txt');git('-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','-qm','fixture');
 const head=git('rev-parse','HEAD'),app=join(home,'Library/Application Support/Threadflo HQ');
 mkdirSync(app,{recursive:true});mkdirSync(join(home,'.claude-threadflo-hq'),{mode:0o700});
 writeFileSync(join(app,'verification.json'),JSON.stringify(['claude','codex'].map(provider=>({id:randomUUID(),provider,base:head,cli:'1.0.0',started:Date.now()-1000,finished:Date.now(),status:'Passed'}))));
 for(const bin of ['claude','cursor-agent','codex']){
  writeFileSync(join(home,bin),`#!/usr/bin/env node
const a=process.argv.slice(2),fs=require('fs'),bin='${bin}';
if(a.includes('--help'))console.log('cursor --ignore-user-config --ephemeral --disable --sandbox --print --mode --setting-sources --strict-mcp-config --tools --permission-mode --no-session-persistence --output-format --disallowedTools');
else if(a.includes('status')&&bin==='claude')console.log(JSON.stringify({configDirectory:process.env.CLAUDE_CONFIG_DIR,loggedIn:true,apiProvider:'firstParty',authMethod:'claude.ai'}));
else if(a.includes('status'))console.log('Logged in using ChatGPT');
else{fs.appendFileSync(process.env.HOME+'/LAUNCHED',[bin,...a].join(' ')+'\\n');process.exit(9)}`,{mode:0o700});
 }
 const proc=spawn(process.execPath,[fileURLToPath(new URL('./service.mjs',import.meta.url))],{cwd:home,env,stdio:['pipe','pipe','inherit']});
 t.after(()=>{proc.kill('SIGKILL');rmSync(home,{recursive:true,force:true})});
 const send=x=>proc.stdin.write(JSON.stringify(x)+'\n');
 const seen=[],failed=[];
 const grant={token:randomUUID(),limit:2,batch:true,tasks:3,cursor:true};
 // What 9.0.0 sent to arm pickup, V2 handoffs and a V3 or V4 allowance. None of it is read now.
 send({enabled:['claude','cursor','codex'],handoffs:true,privateSync:true,operations:true,v3:grant});
 send({enabled:['claude','codex'],v3:{...grant,batch:false}});
 await new Promise(r=>setTimeout(r,700));
 assert.deepEqual(seen,[]);
 const spec=objective=>({objective,priority:'normal',baseline:head,repository,ref:head,policy:'offline-internal-v1'});
 const queue=[
  {rows:[{id:randomUUID(),provider:'claude',instructions:legacy.plain,expires:new Date(Date.now()+60000).toISOString()}]},
  {id:randomUUID(),provider:'claude',component:'module:sales',instructions:legacy.v4,expires:new Date(Date.now()+60000).toISOString()},
  ...Object.values(legacy).map(text=>({job:{goal:randomUUID(),fence:1,state:'claimed',control:null,plan:null,planSha256:null,approvedPlanSha256:null,
   packet:{goal:randomUUID(),spec:spec(text),knowledge:{session:randomUUID(),pinned:{components:['module:sales']}}}}}))];
 const total=queue.length;
 let claims=0,drained;
 const answers=[],empty=new Promise(r=>{drained=r});
 createInterface({input:proc.stdout}).on('line',line=>{
  const msg=JSON.parse(line);seen.push(msg);
  if(msg.objectiveEnd)answers.push(msg.objectiveEnd);
  if(!msg.n)return;
  const body=JSON.parse(msg.payload);
  if(msg.route==='claim'){
   assert.deepEqual(body,{repository,deliver:true,ship:true,pictures:true,parts:true});
   if(!queue.length){drained();send({n:msg.n,status:200,data:{job:null}});return}
   claims++;send({n:msg.n,status:200,data:queue.shift()});
  }else if(msg.route==='report'){
   failed.push([body.state,body.reason]);send({n:msg.n,status:200,data:{state:body.state,recorded:(body.events||[]).length}});
  }else send({n:msg.n,status:409,data:{error:'stale_claim'}});
 });
 send({accepting:true,enrolled:true,enabled:['claude','codex'],handoffs:true,v3:grant});
 await empty;
 assert.equal(claims,total);
 // Plain prose starts one read-only planner (the default, Codex). It fails here, and nothing else starts.
 assert.deepEqual(failed,Object.keys(legacy).map(name=>['failed',name==='plain'?'planning_failed':'packet_unsupported']));
 const launched=readFileSync(join(home,'LAUNCHED'),'utf8').trim().split('\n');
 assert.equal(launched.length,1);
 assert.match(launched[0],/^codex exec --ignore-user-config --disable hooks --ephemeral --sandbox read-only --json -o .+\/plan-[0-9a-f-]{36}\/answer\.txt -$/);
 rmSync(join(home,'LAUNCHED'));
 // Only the four worker routes are ever requested, and never with a credential.
 assert.ok(seen.filter(m=>m.n).every(m=>['claim','heartbeat','report','result'].includes(m.route)&&typeof m.payload==='string'));
 assert.ok(!seen.some(m=>m.confirm||m.objectiveOffer||m.loopJob));
 assert.ok(!JSON.stringify(seen).match(/deviceSecret|accessToken|Bearer/));
 assert.equal(existsSync(join(home,'LAUNCHED')),false);
 assert.deepEqual(readdirSync(join(home,'Threadflo-HQ-sessions')),[]);
 assert.equal(readFileSync(join(home,'example.txt'),'utf8'),'base');
 // The site features are off, cleanly: a refusal, not a half-run.
 send({accepting:false,enrolled:true});
 await new Promise(r=>setTimeout(r,300));
 for(const m of [{loopPreview:true},{deskPreview:true},{planPreview:true},{loopStart:randomUUID()},{deskStart:randomUUID(),repairs:false}]){
  send(m);
  for(let i=0;i<300&&!answers.length;i++)await new Promise(r=>setTimeout(r,50));
  assert.match(answers.shift()??'',/retired HQ site/,JSON.stringify(m));
 }
 assert.equal(existsSync(join(home,'LAUNCHED')),false);
});

// main.swift cannot be compiled here. These are text checks only: they catch a retired
// path coming back, not a build error.
test('Swift and installer source: one transport, seven routes, no site, no retired grants',()=>{
 const swift=readFileSync(new URL('main.swift',import.meta.url),'utf8'),install=readFileSync(new URL('install.sh',import.meta.url),'utf8');
 const service=readFileSync(new URL('service.mjs',import.meta.url),'utf8');
 assert.ok(!/chatgpt\.site|WKWebView|import WebKit|callAsyncJavaScript|WKWebsiteDataStore/.test(swift));
 for(const gone of ['Allow V2 handoffs','Allow one V3 session','Allow one V4 batch','Copy V2 request','Copy V3 request','Copy V4 request','Stop V4 or V3','Open HQ / Sign in','Open Operations','Open planner in HQ','armToken','"handoffs"','"v3"','"enabled"','"cancelV3"'])
  assert.ok(!swift.includes(gone),gone);
 assert.ok(swift.includes('let nodeRoutes: Set<String> = ["claim","heartbeat","report","result","picture"]'));
 assert.ok(swift.includes('let workerRoutes: Set<String> = ["claim","heartbeat","report","result","picture","enrol","token"]'));
 assert.ok(swift.includes('url.scheme == "https", url.host == base.host'));
 assert.ok(swift.includes('let siteFeatures = false'));
 assert.ok(swift.includes('guard nodeRoutes.contains(route)'));
 // Both sides agree on the idle state the menu waits for.
 assert.ok(swift.includes('let idleState = "'+service.match(/const idle='([^']+)'/)[1]+'"'));
 // The device secret is sent to the token route only, and no reply from enrol or token is written to Node.
 assert.equal(swift.split('deviceSecret').length-1,4);
 assert.ok(!/emit\([^)]*(secret|access|token)/i.test(swift));
 for(const menu of ['Accept HQ jobs on this Mac','Enrol this Mac…','Open HQ','Review V5 objective from clipboard…','Preview V5 drill…','Continue saved batch…','Review saved patches only…','Verify '])
  assert.ok(swift.includes('"'+menu),menu);
 const parts=install.match(/for part in ([^;]+);/)[1].split(' ');
 for(const part of parts)assert.ok(existsSync(new URL(part+'.mjs',import.meta.url)),part);
 for(const part of ['service','site','ledger','digest','worker','planning','gemini'])assert.ok(parts.includes(part),part);
 // Gemini mirrors the other agents: a Verify item, and the per-Mac choice of HQ job agents.
 assert.ok(swift.includes('"gemini":"Gemini on Mac"')&&swift.includes('for key in ["codex","cursor","claude","gemini","local","cloud"]'));
 // The open model: Verify Local on Mac and Verify Cloud on Mac, the choice under HQ job agents with both model names, and the out-of-tokens lines.
 assert.ok(swift.includes('"local":"Local on Mac"')&&swift.includes('"cloud":"Cloud on Mac"'));
 for(const text of ['"Open model for simple tasks"','"openModel":openModel','"localModel":localModel','"openrouterModel":openrouterModel','msg["usage"] as? [String]','showUsage(lines)'])assert.ok(swift.includes(text),text);
 // The old on/off switch is gone, and the choices are exactly the ones worker.mjs accepts. Cloudflare is not offered.
 assert.ok(!swift.includes('localSimple')&&!swift.includes('toggleLocalSimple'));
 assert.deepEqual([...swift.match(/let openChoices[^\n]+/)[0].matchAll(/\("[^"]+","([a-z]+)"\)/g)].map(m=>m[1]),openModels);
 assert.ok(!/cloudflare/i.test(swift.replace(/\/\/[^\n]*/g,'')));
 // The cloud model key: a secure field, the keychain, and one hand-off per start. Never a default, a file or a log.
 for(const text of ['"Cloud model key…"','"Forget cloud model key"','NSSecureTextField','enum CloudKey','static func account(_ service:String) -> String { "cloud-" + service }',
  'msg["needKey"]','send(["keyReply":reply])','send(["cloudKeys":present])','objectiveBusy || activeCheck?.provider == "cloud"','request["sentTo"]','explain("Add a cloud model key first.")'])assert.ok(swift.includes(text),text);
 // The key leaves Swift in one place only, and only booleans say whether one exists.
 assert.equal(swift.split('reply["key"]').length-1,1);
 // Everywhere else the keychain is only asked whether a key exists.
 assert.deepEqual(swift.match(/CloudKey\.load\([^)]*\)(?! [!=]= nil)/g),['CloudKey.load(service)']);
 assert.ok(!/(defaults\.set|print\(|NSLog|os_log)[^\n]*(cloud|\bkey\b)/i.test(swift));
 // Both sides use the same model pattern and the same service address stays out of Swift.
 assert.ok(swift.includes('let openrouterModelPattern = "'+backends.openrouter.model.source.replaceAll('\\/','/')+'"'));
 assert.ok(!swift.includes('openrouter.ai/api'));
 // The menu checks the tag with the same pattern as local.mjs.
 assert.ok(swift.includes('let localModelPattern = "'+readFileSync(new URL('local.mjs',import.meta.url),'utf8').match(/export const modelTag=\/(.+)\/;/)[1]+'"'));
 for(const part of ['local','cloud','exhaustion','difficulty','usage'])assert.ok(parts.includes(part),part);
 for(const text of ['"HQ job agents"','"hqTeam"','("Gemini and Codex",["gemini","codex"])','("Gemini (read only)","gemini")','request["planned"]'])assert.ok(swift.includes(text),text);
 assert.ok(!swift.includes('Planning reads committed files and starts no agent'));
 assert.ok(install.includes('command -v gemini'));
 assert.ok(!parts.includes('queue')&&!parts.includes('flow'));
 assert.ok(install.includes('-framework Security')&&!install.includes('WebKit'));
});

// Gemini as a builder and reviewer. The Mac's own choice of agents, never HQ's.
test('Gemini builds and reviews in turn, never its own work, and the plan names every agent through both approvals',async t=>{
 const env={base,repository};
 for(const builders of [['claude','codex','gemini'],['gemini','codex'],['gemini','claude']]){
  const plan=packetPlan(packetFor(drill),{...env,team:{builders,planner:'codex'}});
  plan.tasks.forEach((task,k)=>{
   assert.equal(task.builder,builders[k%builders.length]);assert.equal(task.reviewer,builders[(k+1)%builders.length]);
   assert.notEqual(task.builder,task.reviewer);
  });
 }
 // The default is exactly what compile() assigns, so existing plans and digests are unchanged.
 assert.deepEqual(packetPlan(packetFor(drill),{...env,team:defaultTeam}),packetPlan(packetFor(drill),env));
 for(const bad of [{builders:['gemini'],planner:'codex'},{builders:['gemini','gemini'],planner:'codex'},{builders:['cursor'],planner:'codex'},
  {builders:['claude','codex'],planner:'cursor'},{builders:['claude','codex','gemini','claude'],planner:'codex'},{builders:'gemini,codex',planner:'codex'},null])
  assert.deepEqual(team(bad),defaultTeam,JSON.stringify(bad));
 const crew={builders:['gemini','codex'],planner:'gemini'},ready=()=>({claude:'ready',codex:'ready',gemini:'ready'});
 // Not verified on this Mac: no claim at all.
 const g=hq(),n=mac(t,g,{team:()=>crew,agents:ready});g.queue(packetFor(drill));
 assert.match(await n.w.tick(),/HQ jobs paused · verify gemini, codex first/);assert.equal(g.calls.length,0);
 const h=hq(),m=mac(t,h,{team:()=>crew,agents:ready}),j=h.queue(packetFor(drill));
 m.receipts.gemini={status:'Passed'};
 assert.match(await m.through(j),/result recorded/);
 assert.deepEqual(j.plan.tasks.map(x=>[x.builder,x.reviewer]),[['gemini','codex'],['codex','gemini'],['gemini','codex']]);
 assert.equal(j.planSha256,planDigest(j.packet.spec,j.plan));assert.equal(j.approvedPlanSha256,j.planSha256);
 assert.deepEqual(m.dialogs[0].plan,j.plan);
 // The runner gets exactly the plan's builder and reviewer for every task.
 for(const routing of m.routings)assert.deepEqual(routing,j.plan.tasks.map(({builder,reviewer,backup})=>({builder,reviewer,...(backup?{backup}:{})})));
 assert.equal(m.starts.length,1);assert.equal(j.state,'awaiting_delivery');
 // A different choice on this Mac after the founder approved: the plan no longer matches, nothing runs.
 const k=hq(),o=mac(t,k,{team:()=>o.crew,agents:ready}),l=k.queue(packetFor(drill));
 o.receipts.gemini={status:'Passed'};o.crew=crew;
 await o.w.tick();k.approve(l);o.crew={builders:['claude','codex','gemini'],planner:'codex'};o.clock+=61000;
 await o.w.tick();
 assert.equal(l.reason,'plan_mismatch');assert.equal(o.dialogs.length,0);assert.equal(o.starts.length,0);
});

test('Cursor builds every task and the others take turns reviewing; it never plans, and running out leaves no gap',()=>{
 const tasks=()=>[1,2,3].map(()=>({difficulty:'hard',files:['lib/a.ts']})),pairs=x=>x.map(t=>t.builder+'>'+t.reviewer);
 for(const builders of [['cursor','claude','codex'],['claude','cursor','codex']]){
  const a=tasks();assign(a,{builders,planner:'codex'});
  assert.deepEqual(pairs(a),['cursor>claude','cursor>codex','cursor>claude']);
  const b=tasks();assign(b,{builders,planner:'codex'},['claude']);
  assert.deepEqual(pairs(b),['cursor>codex','cursor>codex','cursor>codex']);
 }
 // Nobody left to review: refused. Cursor never reviews its own work.
 assert.throws(()=>assign(tasks(),{builders:['cursor','claude'],planner:'codex'},['claude']),e=>e.reason==='subscriptions_exhausted');
 assert.deepEqual(team({builders:['cursor','claude'],planner:'cursor'}),defaultTeam);
 // The menu offers only teams Node accepts.
 const swift=readFileSync(new URL('./main.swift',import.meta.url),'utf8');
 const offered=[...swift.slice(swift.indexOf('let builderChoices'),swift.indexOf('let plannerChoices')).matchAll(/",(\["[^\]]+\])\)/g)].map(m=>JSON.parse(m[1]));
 assert.equal(offered.length,7);
 for(const builders of offered)assert.deepEqual(team({builders,planner:'codex'}).builders,builders);
});

// The planning step. A prose goal becomes a V5 objective through one read-only
// planner start, and the result goes through compile() and both approvals.
const prose='Make the cap inventory available and reserved counts and the purchase pending count correct.';
const answer=async(m,text)=>{m.plan=async(request,{heartbeat})=>{m.clock+=25000;await heartbeat();return {text:typeof text==='function'?text(request):text}}};
const journal=m=>JSON.parse(readFileSync(join(m.dir,'worker-job.json'),'utf8'));

test('a prose goal is planned once, read only, approved in HQ with its provenance, confirmed on the Mac and run',async t=>{
 const h=hq(),m=mac(t,h),j=h.queue(packetFor(prose));
 answer(m,'```\n'+drill+'\n```');
 assert.match(await m.w.tick(),/waiting for a founder/);
 assert.equal(m.planned.length,1);
 const [request]=m.planned;
 assert.equal(request.provider,'codex');assert.equal(request.base,base);
 assert.equal(request.prompt,planPrompt({prose,components:['module:inventory','module:purchase'],base}));
 assert.ok(request.prompt.endsWith(JSON.stringify(prose)));
 // The lease was kept while the planner worked.
 assert.ok(h.sent('heartbeat').some(b=>b.fence===1));
 // The plan says where it came from and holds the exact V5 text that will run.
 assert.equal(j.plan.origin,'planned');assert.equal(j.plan.prose,prose);assert.equal(j.plan.planner,'codex');
 assert.equal(j.plan.objective,drill.trim());assert.equal(j.plan.limits.planningStarts,'1');
 assert.deepEqual(j.plan,wire(plannedPlan(j.packet,{base,repository},{text:drill.trim(),provider:'codex'})));
 assert.equal(j.planSha256,planDigest(j.packet.spec,j.plan));
 // The journal also keeps how long the planning start took, for the job's usage summary.
 assert.deepEqual(journal(m).plans,[{goal:j.goal,baseline:base,planSha256:j.planSha256,text:drill.trim(),provider:'codex',seconds:25}]);
 assert.equal(m.starts.length,0);assert.equal(m.dialogs.length,0);
 // Approved: the re-claim rebuilds the plan from the journal. The planner is not asked again.
 h.approve(j);m.clock+=61000;
 assert.match(await m.w.tick(),/result recorded/);
 assert.equal(m.planned.length,1);
 assert.deepEqual(m.dialogs[0].plan,j.plan);assert.equal(m.dialogs[0].planSha256,j.planSha256);
 assert.equal(m.prepared.at(-1),drill.trim());
 assert.equal(j.state,'awaiting_delivery');assert.equal(m.starts.length,1);
 assert.deepEqual(j.events.filter(e=>e.kind==='mac_approved').map(e=>e.details.planSha256),[j.planSha256]);
 // The plan's text is dropped when its job ends.
 assert.equal(existsSync(join(m.dir,'worker-job.json')),false);
 // After a restart the journal is still used, and the planner still runs once.
 const g=hq(),n=mac(t,g),k=g.queue(packetFor(prose));
 answer(n,drill);
 await n.w.tick();g.approve(k);
 n.w=n.make();n.clock+=61000;
 assert.match(await n.w.tick(),/result recorded/);
 assert.equal(n.planned.length,1);assert.equal(k.state,'awaiting_delivery');
});

test('an approved prose plan without its journal is plan_unavailable: never planned again',async t=>{
 // This Mac lost its journal (a reinstall).
 const h=hq(),m=mac(t,h),j=h.queue(packetFor(prose));
 answer(m,drill);
 await m.w.tick();
 rmSync(join(m.dir,'worker-job.json'));m.w=m.make();h.approve(j);
 await m.w.tick();
 assert.equal(j.state,'failed');assert.equal(j.reason,'plan_unavailable');
 assert.equal(m.planned.length,1);assert.equal(m.dialogs.length,0);assert.equal(m.starts.length,0);
 // Another Mac, after a founder released the plan to any Mac.
 const g=hq(),n=mac(t,g),o=mac(t,g),k=g.queue(packetFor(prose));
 answer(n,drill);answer(o,drill);
 await n.w.tick();g.approve(k);
 await o.w.tick();
 assert.equal(k.reason,'plan_unavailable');
 assert.equal(o.planned.length,0);assert.equal(o.dialogs.length,0);assert.equal(o.starts.length,0);
 // A journal entry for another baseline or digest does not count.
 const e=hq(),q=mac(t,e),l=e.queue(packetFor(prose));
 answer(q,drill);
 await q.w.tick();
 const saved=journal(q);saved.plans[0].planSha256='0'.repeat(64);writeFileSync(join(q.dir,'worker-job.json'),JSON.stringify(saved));
 q.w=q.make();e.approve(l);q.clock+=61000;
 await q.w.tick();
 assert.equal(l.reason,'plan_unavailable');assert.equal(q.planned.length,1);
});

test('a planned objective that fails compile, the scope or the screens is planned once more, then plan_rejected; private text never is',async t=>{
 const secret='sk-'+'a'.repeat(30);
 const cases={
  hidden:drill.replace('hq-checks/available-v5.mjs','.env'),
  command:drill.replace('Checks: {"fn":"available"','Checks: npm test\n{"fn":"available"'),
  scope:drill.replace('Component: module:purchase','Component: module:sales'),
  prose:'Here is the plan you asked for:\n'+drill,
  empty:'',
  large:drill+' '+'x'.repeat(6000),
  path:drill.replace('No imports.','No imports. See /Users/founder/notes.'),
  key:drill.replace('No imports.','No imports. Token '+secret+'.'),
  credential:drill.replace('No imports.','No imports. api_key = "abcdefghijklmnop".'),
  mail:drill.replace('No imports.','No imports. Ask someone@example.invalid.')};
 for(const [name,text] of Object.entries(cases)){
  const h=hq(),m=mac(t,h),j=h.queue(packetFor(prose));
  answer(m,text);
  assert.match(await m.w.tick(),/plan rejected/,name);
  assert.equal(j.state,'failed',name);assert.equal(j.reason,'plan_rejected',name);
  const starts=['path','key','credential','mail'].includes(name)?1:2;
  assert.equal(m.planned.length,starts,name);assert.equal(m.prepared.length,0,name);assert.equal(j.plan,null,name);
  // Never a third time: the next tick has nothing to do.
  assert.equal(await m.w.tick(),'Waiting for HQ jobs',name);assert.equal(m.planned.length,starts,name);
  const sent=JSON.stringify(h.calls);
  assert.ok(!sent.includes(secret)&&!sent.includes('/Users/')&&!sent.includes('abcdefghijklmnop')&&!sent.includes('someone@'),name);
  assert.equal(existsSync(join(m.dir,'worker-job.json')),false,name);
 }
 // A planner error, and a planner that answers nothing, are planning_failed.
 for(const reply of [{error:'CLI exited with code 1'},null,{text:42}]){
  const h=hq(),m=mac(t,h),j=h.queue(packetFor(prose));
  m.plan=async()=>reply;
  await m.w.tick();
  assert.equal(j.reason,'planning_failed');assert.equal(m.planned.length,1);
 }
 // A packet the Mac cannot run is refused before any planner starts.
 for(const [packet,reason] of [[packetFor(prose,'2'.repeat(40)),'baseline_mismatch'],[packetFor(prose,base,['bad component']),'component_out_of_scope'],
  [packetFor('line\u0007bell'),'packet_invalid'],[{...packetFor(prose),spec:{...packetFor(prose).spec,repository:'https://example.com/x.git'}},'repository_mismatch']]){
  const h=hq(),m=mac(t,h),j=h.queue(packet);
  answer(m,drill);
  await m.w.tick();
  assert.equal(j.reason,reason);assert.equal(m.planned.length,0,reason);
 }
});

test('a plan that breaks a rule is planned once more with the rule, and the approved plan says there were two starts',async t=>{
 const h=hq(),m=mac(t,h),j=h.queue(packetFor(prose)),prompts=[];
 m.plan=async({prompt})=>{prompts.push(prompt);return {text:prompts.length===1?drill.replace('hq-checks/available-v5.mjs','.env'):drill,usage:{input:10,output:5}}};
 await m.w.tick();
 assert.equal(j.state,'awaiting_plan_approval');assert.equal(j.plan.limits.planningStarts,'2');
 assert.equal(prompts.length,2);assert.ok(prompts[1].startsWith(prompts[0]));assert.match(prompts[1],/refused by the rules above[\s\S]*objective_rejected/);
 assert.equal(journal(m).plans[0].starts,2);assert.deepEqual(journal(m).plans[0].usage,{input:20,output:10});
 // The approved plan is derived again from the journal, equal to itself, and runs.
 h.approve(j);m.w=m.make();m.clock+=61000;
 assert.match(await m.w.tick(),/result recorded/);assert.equal(prompts.length,2);
 // A planner that fails is not asked again.
 const g=hq(),n=mac(t,g),k=g.queue(packetFor(prose));
 n.plan=async()=>({error:'CLI exited with code 1'});await n.w.tick();
 assert.equal(k.reason,'planning_failed');assert.equal(n.planned.length,1);
});

test('a run that stops says which rule stopped it, with the reviewer\'s words; an unknown one stays general',async t=>{
 for(const [why,reason,detail] of [[{cause:'review_unresolved',note:'The total is still wrong.'},'review_unresolved','The total is still wrong.'],
  [{cause:'review_decision',note:''},'review_decision','Stopped · A shared check stopped the objective.'],[{cause:'made_up',note:'x'},'run_incomplete','Stopped · A shared check stopped the objective.']]){
  const h=hq(),m=mac(t,h),j=h.queue(packetFor(drill));
  m.complete=false;m.why=why;await m.through(j);
  assert.equal(j.reason,reason);assert.equal(j.events.find(e=>e.kind==='failed').details.detail,detail);
 }
});

test('a pause or cancel while the planner works stops it, and the chosen planner is the one asked',async t=>{
 for(const [control,state] of [['pause','paused'],['cancel','cancelled']]){
  const h=hq(),m=mac(t,h),j=h.queue(packetFor(prose));
  let aborted=null;
  m.plan=async(request,{signal,heartbeat})=>{j.control=control;m.clock+=25000;try{await heartbeat()}catch{}aborted=signal.aborted;return {text:drill}};
  assert.match(await m.w.tick(),new RegExp(state+' by a founder'));
  assert.equal(aborted,true);assert.equal(j.state,state);assert.equal(j.plan,null);
  assert.equal(h.sent('report').some(r=>r.state==='awaiting_plan_approval'),false);
 }
 const crew={builders:['gemini','claude'],planner:'gemini'};
 const h=hq(),m=mac(t,h,{team:()=>crew,agents:()=>({claude:'ready',codex:'ready',gemini:'ready'})}),j=h.queue(packetFor(prose));
 m.receipts.gemini={status:'Passed'};
 answer(m,drill);
 await m.w.tick();
 assert.equal(m.planned[0].provider,'gemini');assert.equal(j.plan.planner,'gemini');
 assert.deepEqual(j.plan.tasks.map(x=>[x.builder,x.reviewer]),[['gemini','claude'],['claude','gemini'],['gemini','claude']]);
});

// The local model and subscriptions that run out of tokens. The plan names who
// builds and reviews every task; both approvals cover exactly that; nothing switches.
const simpleDrill=drill.trim().replace(/^(Checks: .*)$/gm,'$1\nDifficulty: simple');
const mixedDrill=simpleDrill.replace('Difficulty: simple\n','');
const withLocal={builders:['claude','codex'],planner:'codex',openModel:'local',localModel:'qwen2.5-coder:32b'};
const allReady=()=>({claude:'ready',codex:'ready',gemini:'ready',local:'ready'});

test('local builds simple tasks, a subscription reviews them, and both approvals round-trip the exact plan',async t=>{
 // Not verified: Local is one of this Mac's agents now, so nothing is claimed.
 const g=hq(),n=mac(t,g,{team:()=>withLocal,agents:allReady});g.queue(packetFor(mixedDrill));
 assert.match(await n.w.tick(),/verify claude, codex, local first/);assert.equal(g.calls.length,0);
 // Verified, but Ollama is not running: it waits and says why.
 const e=hq(),q=mac(t,e,{team:()=>withLocal,agents:()=>({...allReady(),local:'Ollama is not running on this Mac'})});e.queue(packetFor(mixedDrill));
 q.receipts.local={status:'Passed'};
 assert.equal(await q.w.tick(),'HQ jobs paused · local model not ready (Ollama is not running on this Mac) · start Ollama or switch the local model off');
 assert.equal(e.calls.length,0);
 const h=hq(),m=mac(t,h,{team:()=>withLocal,agents:allReady}),j=h.queue(packetFor(mixedDrill));
 m.receipts.local={status:'Passed'};
 assert.match(await m.through(j),/result recorded/);
 assert.deepEqual(j.plan.tasks.map(x=>[x.difficulty,x.builder,x.reviewer]),[['hard','claude','codex'],['simple','local','codex'],['simple','local','claude']]);
 assert.equal(j.plan.localModel,'qwen2.5-coder:32b');
 assert.deepEqual([j.plan.limits.localCorrections,j.plan.limits.localMinutes,j.plan.limits.maxStarts],['1','10','22']);
 assert.equal(j.planSha256,planDigest(j.packet.spec,j.plan));assert.equal(j.approvedPlanSha256,j.planSha256);
 assert.deepEqual(m.dialogs[0].plan,j.plan);assert.equal(m.dialogs[0].planSha256,j.planSha256);
 assert.deepEqual(j.events.filter(e=>e.kind==='mac_approved').map(e=>e.details.planSha256),[j.planSha256]);
 // The runner gets exactly the plan's builder and reviewer for every task, local included.
 assert.equal(m.routings.length,2);
 for(const routing of m.routings)assert.deepEqual(routing,j.plan.tasks.map(({builder,reviewer,backup})=>({builder,reviewer,...(backup?{backup}:{})})));
 assert.equal(m.starts.length,1);assert.equal(j.state,'awaiting_delivery');
 // The local model never reviews, in any plan this Mac makes.
 assert.ok(j.plan.tasks.every(x=>x.reviewer!=='local'));
});

test('planning avoids subscriptions that are out of tokens, and fails plainly when none is left for a hard task',async t=>{
 const three={builders:['claude','codex','gemini'],planner:'codex',openModel:'off',localModel:'qwen2.5-coder:32b'};
 // Codex is out: Claude Code plans instead, and the plan names Claude Code and Gemini only.
 const h=hq(),m=mac(t,h,{team:()=>three,agents:allReady,usage:()=>({codex:{until:null}})}),j=h.queue(packetFor(prose));
 m.receipts.gemini={status:'Passed'};answer(m,drill);
 assert.match(await m.w.tick(),/waiting for a founder/);
 assert.equal(m.planned[0].provider,'claude');assert.equal(j.plan.planner,'claude');
 assert.deepEqual(j.plan.tasks.map(x=>[x.builder,x.reviewer]),[['claude','gemini'],['gemini','claude'],['claude','gemini']]);
 assert.deepEqual(j.plan.unavailable,['codex']);
 // Codex resets before the approval: the approved plan is still exactly the same, and runs as approved.
 const k=hq(),o=mac(t,k,{team:()=>three,agents:allReady,usage:()=>o.out}),l=k.queue(packetFor(drill));
 o.receipts.gemini={status:'Passed'};o.out={codex:{until:null}};
 await o.w.tick();
 assert.deepEqual(l.plan.unavailable,['codex']);
 k.approve(l);o.out={};o.clock+=61000;
 assert.match(await o.w.tick(),/result recorded/);
 assert.deepEqual(o.routings.at(-1),l.plan.tasks.map(({builder,reviewer})=>({builder,reviewer})));
 assert.ok(!o.routings.at(-1).some(r=>r.builder==='codex'||r.reviewer==='codex'));
 // Two agents, one out of tokens: a hard task has no independent reviewer. No silent fallback to the local model.
 for(const crew of [defaultTeam,withLocal]){
  const e=hq(),q=mac(t,e,{team:()=>crew,agents:allReady,usage:()=>({codex:{until:Date.now()+3600000}})}),x=e.queue(packetFor(mixedDrill));
  q.receipts.local={status:'Passed'};
  assert.match(await q.w.tick(),/subscriptions exhausted/);
  assert.equal(x.state,'failed');assert.equal(x.reason,'subscriptions_exhausted');assert.equal(x.plan,null);
  assert.equal(q.prepared.length,0);assert.equal(q.starts.length,0);
 }
 // A prose goal whose planner and the other builder are out: Gemini, the one left, plans; the hard tasks cannot be routed.
 const p=hq(),r=mac(t,p,{team:()=>three,agents:allReady,usage:()=>({codex:{until:null},claude:{until:null}})}),y=p.queue(packetFor(prose));
 r.receipts.gemini={status:'Passed'};answer(r,drill);
 await r.w.tick();
 assert.equal(r.planned[0].provider,'gemini');assert.equal(y.reason,'subscriptions_exhausted');assert.equal(y.plan,null);
 // Every subscription out: this Mac does not claim at all. The job waits in the queue.
 const s=hq(),u=mac(t,s,{usage:()=>({codex:{until:null},claude:{until:null}})}),z=s.queue(packetFor(drill));
 assert.match(await u.w.tick(),/HQ jobs paused · every subscription is out of tokens/);
 assert.equal(z.state,'queued');assert.equal(s.calls.length,0);
});

test('out of tokens during a run stops that task with provider_exhausted, and no other agent takes over',async t=>{
 const h=hq(),m=mac(t,h,{team:()=>withLocal,agents:allReady}),j=h.queue(packetFor(mixedDrill));
 m.receipts.local={status:'Passed'};
 const until=m.clock+2*3600000;
 m.during=async i=>{if(i===1)m.w.exhausted({provider:'claude',until})};
 assert.match(await m.through(j),/provider exhausted/);
 assert.equal(j.state,'failed');assert.equal(j.reason,'provider_exhausted');
 assert.equal(m.stops,1);assert.equal(m.starts.length,1);
 // One event: the provider and when it resets, nothing else.
 const spent=j.events.filter(e=>e.kind==='provider_exhausted');
 assert.deepEqual(spent.map(e=>e.details),[{provider:'claude',until:new Date(until).toISOString()}]);
 // The plan stayed as approved: no new plan, no new routing, no new run.
 assert.equal(h.sent('report').filter(r=>r.state==='awaiting_plan_approval').length,1);
 assert.equal(m.routings.length,2);assert.equal(await m.w.tick(),'Waiting for HQ jobs');assert.equal(m.starts.length,1);
 // The planner running out of tokens: the same, before any plan is sent.
 const g=hq(),n=mac(t,g),k=g.queue(packetFor(prose));
 n.plan=async()=>({error:'Out of tokens',exhausted:{provider:'codex'}});
 await n.w.tick();
 assert.equal(k.reason,'provider_exhausted');assert.equal(k.plan,null);
 assert.deepEqual(k.events.filter(e=>e.kind==='provider_exhausted').map(e=>e.details),[{provider:'codex'}]);
 // An approved plan whose agent ran out of tokens since: refused before the dialog. A new plan needs new approvals.
 const e=hq(),o=mac(t,e,{usage:()=>o.out}),l=e.queue(packetFor(drill));
 o.out={};
 await o.w.tick();e.approve(l);o.out={codex:{until:null}};o.clock+=61000;
 await o.w.tick();
 assert.equal(l.reason,'provider_exhausted');assert.equal(o.dialogs.length,0);assert.equal(o.starts.length,0);
 assert.deepEqual(l.events.filter(x=>x.kind==='provider_exhausted').map(x=>x.details),[{provider:'codex'}]);
});

// ---- Judge jobs: an item judged against its manifesto (judge.mjs). Read only.
const assessSpec={objective:'Judge Purchase against its manifesto\nRead only.',priority:'normal',baseline:base,repository,ref:base,policy:assessPolicy,
 component:'module:purchase',manifestoPath:'docs/manifesto/module/purchase.md',manifestoRevision:'e'.repeat(64)};
const assessPacket=(spec={})=>{const goal=randomUUID();return {goal,kind:'assess',spec:{...assessSpec,...spec},knowledge:{pinned:{components:['module:purchase']}}}};
const criteria3=[{id:'D1',text:'One'},{id:'D2',text:'Two'},{id:'D3',text:'Three'}];
// A simulated judge: one verdict for each criterion, citing a file that exists.
const says=(...verdicts)=>({criteria:criteria3,answer:checkEvidence(readAnswer(JSON.stringify({criteria:verdicts.map((verdict,k)=>({id:'D'+(k+1),verdict,reason:'Reason '+(k+1),
 evidence:[{path:'lib/purchase.ts',lines:'3-9',note:'Note '+(k+1)}]})),overall:'achieved',gaps:['Returns are not reconciled'],nextCheck:'Post a return'}),criteria3,screened),()=>true)});
function judging(t,h,answers,options={}){
 const m=mac(t,h,{judge:async(request,context)=>{m.judged.push(request);m.signals.push(context.signal);m.clock+=25000;await m.whileJudging?.(request);await context.heartbeat();
  const a=answers[request.provider];return typeof a==='function'?a(request,context):a},...options});
 m.judged=[];m.signals=[];
 return m;
}

test('a judge job is planned with no agent, waits for both approvals, only reads and records a verdict',async t=>{
 const h=hq(),m=judging(t,h,{claude:says('met','met','not_met'),codex:says('met','not_met','not_met')}),j=h.queue(assessPacket());
 assert.equal(await m.w.tick(),'HQ job · plan sent · waiting for a founder');
 // The plan is fixed by the packet and this Mac's two judges. No planner, no objective, no dialog, no judge yet.
 assert.deepEqual(j.plan,assessPlan(j.packet.spec,{builders:['claude','codex']}).plan);
 assert.deepEqual([j.plan.format,j.plan.kind,j.plan.judge,j.plan.second,j.plan.limits],['threadflo-hq-mac/assess/1','assess','claude','codex',{starts:'2',minutes:'10'}]);
 assert.equal(j.planSha256,planDigest(j.packet.spec,j.plan));
 assert.deepEqual([m.planned.length,m.prepared.length,m.dialogs.length,m.judged.length],[0,0,0,0]);
 // Approved by nobody: it waits, however long.
 for(let i=0;i<3;i++){m.clock+=61000;assert.equal(await m.w.tick(),'HQ job · waiting for a founder to approve the plan')}
 assert.deepEqual([m.dialogs.length,m.judged.length],[0,0]);
 // HQ approved, the Mac declined: nothing is judged.
 const declined=h.queue(assessPacket());j.state='cancelled';j.parked=false;
 m.w=m.make();rmSync(join(m.dir,'worker-job.json'),{force:true});m.w=m.make();
 m.answer=false;
 await m.through(declined);
 assert.deepEqual([declined.state,declined.reason,m.judged.length,m.dialogs.length],['failed','mac_declined',0,1]);
 assert.equal(m.dialogs[0].assess,true);
 // Both approvals: two different judges, one after the other, and a verdict.
 m.answer=true;
 const k=h.queue(assessPacket());
 assert.equal(await m.through(k),'HQ job · verdict recorded · nothing was changed');
 assert.deepEqual(m.judged.map(r=>r.provider),['claude','codex']);
 assert.deepEqual(m.judged[0].spec,k.packet.spec);
 assert.equal(m.dialogs.at(-1).planSha256,k.planSha256);
 assert.deepEqual(k.events.filter(e=>e.kind==='mac_approved').map(e=>e.details),[{planSha256:k.planSha256}]);
 assert.equal(k.state,'awaiting_delivery');
 const {receipt:r,verdict}=k.candidate;
 assert.equal(verdict,'human_review');
 assert.deepEqual([r.kind,r.component,r.manifestoRevision,r.base,r.planSha256,r.judges,r.overall,r.met,r.total],
  ['assess','module:purchase','e'.repeat(64),base,k.planSha256,['claude','codex'],'not_yet',1,3]);
 // D1 both met; D2 disagreed, so unclear with both reasons; D3 both not met.
 assert.deepEqual(r.criteria.map(c=>[c.id,c.verdict]),[['D1','met'],['D2','unclear'],['D3','not_met']]);
 assert.deepEqual(r.criteria[1].judged,[{judge:'claude',verdict:'met',reason:'Reason 2'},{judge:'codex',verdict:'not_met',reason:'Reason 2'}]);
 assert.deepEqual(r.criteria[0].evidence,[{path:'lib/purchase.ts',lines:'3-9',note:'Note 1'}]);
 assert.match(r.judgedAt,/^\d{4}-\d\d-\d\dT/);
 // Nothing was built: the runner never prepared or started, and no session folder exists.
 assert.deepEqual([m.prepared.length,m.starts.length,m.planned.length,readdirSync(m.root)],[0,0,0,[]]);
 assert.equal(existsSync(join(m.dir,'worker-job.json')),false);
});

test('a judge job achieves only when both judges find every criterion met, and stops cleanly when one cannot answer',async t=>{
 const h=hq(),m=judging(t,h,{claude:says('met','met','met'),codex:says('met','met','met')}),j=h.queue(assessPacket());
 await m.through(j);
 assert.deepEqual([j.candidate.receipt.overall,j.candidate.receipt.met],['achieved',3]);
 // One judge fails: no verdict from the other alone.
 const g=hq(),n=judging(t,g,{claude:says('met','met','met'),codex:{error:'not JSON',reason:'verdict_rejected'}}),k=g.queue(assessPacket());
 assert.match(await n.through(k),/verdict rejected/);
 assert.deepEqual([k.state,k.reason,k.candidate],['failed','verdict_rejected',null]);
 const mismatch=g.queue(assessPacket());
 n.w=n.make();
 const o=judging(t,g,{claude:{error:'Manifesto differs from the revision HQ pinned',reason:'manifesto_mismatch'}});
 await o.through(mismatch);
 assert.deepEqual([mismatch.reason,o.judged.length],['manifesto_mismatch',1]);
 const dead=g.queue(assessPacket()),p=judging(t,g,{claude:null});
 await p.through(dead);
 assert.equal(dead.reason,'judging_failed');
 // The second judge runs out of tokens: provider_exhausted, and no other agent takes over.
 const spent=g.queue(assessPacket()),q=judging(t,g,{claude:says('met','met','met'),codex:{error:'Out of tokens',exhausted:{provider:'codex'}}});
 await q.through(spent);
 assert.deepEqual([spent.reason,q.judged.map(r=>r.provider)],['provider_exhausted',['claude','codex']]);
 assert.deepEqual(spent.events.filter(e=>e.kind==='provider_exhausted').map(e=>e.details),[{provider:'codex'}]);
 // A judge named in an approved plan ran out of tokens since: refused before the dialog.
 const late=g.queue(assessPacket()),u=judging(t,g,{},{usage:()=>u.out});
 u.out={};await u.w.tick();g.approve(late);u.out={claude:{until:null}};u.clock+=61000;await u.w.tick();
 assert.deepEqual([late.reason,u.dialogs.length,u.judged.length],['provider_exhausted',0,0]);
});

test('a judge job obeys the same refusals: another commit, a packet that is not a judge packet, no two subscriptions, a founder cancel',async t=>{
 for(const [spec,reason,options] of [[{baseline:'2'.repeat(40)},'baseline_mismatch'],[{repository:'https://github.com/other/repo.git'},'repository_mismatch'],
  [{manifestoPath:'AGENTS.md'},'packet_invalid'],[{policy:'offline-internal-v1'},'packet_invalid'],[{component:'x'},'packet_invalid'],
  [{},'subscriptions_exhausted',{usage:()=>({codex:{until:null}})}]]){
  const h=hq(),m=judging(t,h,{},options),j=h.queue(assessPacket(spec));
  await m.w.tick();
  assert.deepEqual([j.state,j.reason,j.plan,m.judged.length],['failed',reason,null,0],reason);
 }
 // The local model can build simple tasks on this Mac. It still never judges.
 const h=hq(),m=judging(t,h,{claude:says('met','met','met'),codex:says('met','met','met')},{team:()=>({builders:['claude','codex'],planner:'codex',localSimple:true,localModel:'qwen2.5-coder:32b'}),agents:()=>({claude:'ready',codex:'ready',local:'ready'})});
 m.receipts.local={status:'Passed'};
 const j=h.queue(assessPacket());
 await m.through(j);
 assert.deepEqual([j.plan.judge,j.plan.second,m.judged.map(r=>r.provider)],['claude','codex',['claude','codex']]);
 assert.ok(!JSON.stringify(j.plan).includes('local'));
 // A plan changed in HQ's copy is not what this Mac derives: refused, nothing judged.
 const g=hq(),n=judging(t,g,{}),k=g.queue(assessPacket());
 await n.w.tick();
 k.plan={...k.plan,second:'gemini'};k.planSha256=k.approvedPlanSha256=planDigest(k.packet.spec,k.plan);
 n.clock+=61000;n.w=n.make();rmSync(join(n.dir,'worker-job.json'),{force:true});n.w=n.make();
 await n.w.tick();
 assert.deepEqual([k.reason,n.judged.length,n.dialogs.length],['plan_mismatch',0,0]);
 // A founder cancels while the first judge reads: the judge is stopped and the second never starts.
 const c=hq(),o=judging(t,c,{claude:says('met','met','met'),codex:says('met','met','met')}),l=c.queue(assessPacket());
 o.whileJudging=async()=>{l.control='cancel'};
 await o.through(l);
 assert.deepEqual([l.state,o.judged.length,l.candidate,o.signals[0].aborted],['cancelled',1,null,true]);
});

// An open model in the cloud. The plan names the service and model, both approvals
// cover exactly that, and a free tier at its limit falls back to the subscriptions.
const withCloud={builders:['claude','codex'],planner:'codex',openModel:'openrouter',localModel:'qwen2.5-coder:32b',openrouterModel:'qwen/qwen3-coder:free'};
const cloudReady=()=>({claude:'ready',codex:'ready',gemini:'ready',cloud:'ready'});
const openChoice={backend:'openrouter',model:'qwen/qwen3-coder:free'};
// What the real runner saves for mixedDrill: two components, the second starts at task 3.
const ran=()=>{
 const ids=[randomUUID(),randomUUID()],at=(task,provider,role,ms,usage)=>({task,provider,role,started:0,finished:ms,spawned:0,exited:ms,outcome:'review',...(usage?{usage}:{})});
 return {groups:[{id:ids[0],component:'module:inventory',offset:0},{id:ids[1],component:'module:purchase',offset:2}],
  runs:[{id:ids[0],ledger:[at(1,'claude','build',60000,{input:1000,output:200,usd:0.03}),at(1,'codex','review',20000,{input:500,output:40}),
    at(2,'cloud','build',90000,{input:2000,output:600}),at(2,'codex','review',15000)]},
   {id:ids[1],ledger:[at(1,'cloud','build',30000),at(1,'claude','review',12000,{input:300,output:30,usd:0.01})]}]};
};

test('cloud builds simple tasks, a subscription reviews them, and both approvals round-trip the plan that names the service',async t=>{
 // Not verified: Cloud is one of this Mac's agents now, so nothing is claimed.
 const g=hq(),n=mac(t,g,{team:()=>withCloud,agents:cloudReady});g.queue(packetFor(mixedDrill));
 assert.match(await n.w.tick(),/verify claude, codex, cloud first/);assert.equal(g.calls.length,0);
 // Verified, but the keychain has no key: it waits and says why.
 const e=hq(),q=mac(t,e,{team:()=>withCloud,agents:()=>({...cloudReady(),cloud:'Add a cloud model key first'})});e.queue(packetFor(mixedDrill));
 q.receipts.cloud={status:'Passed'};
 assert.equal(await q.w.tick(),'HQ jobs paused · cloud model not ready (Add a cloud model key first) · add the key or switch the open model off');
 assert.equal(e.calls.length,0);
 const h=hq(),m=mac(t,h,{team:()=>withCloud,agents:cloudReady}),j=h.queue(packetFor(mixedDrill));
 m.receipts.cloud={status:'Passed'};m.ran=ran();
 assert.match(await m.through(j),/result recorded/);
 assert.deepEqual(j.plan.tasks.map(x=>[x.difficulty,x.builder,x.reviewer]),[['hard','claude','codex'],['simple','cloud','codex'],['simple','cloud','claude']]);
 assert.deepEqual(j.plan.openModel,openChoice);assert.equal(j.plan.localModel,undefined);
 assert.deepEqual([j.plan.limits.cloudCorrections,j.plan.limits.cloudMinutes,j.plan.limits.maxStarts],['1','10','22']);
 // One digest over the plan that names the service: HQ approved it and the Mac dialog showed it.
 assert.equal(j.planSha256,planDigest(j.packet.spec,j.plan));assert.equal(j.approvedPlanSha256,j.planSha256);
 assert.deepEqual(m.dialogs[0].plan,j.plan);assert.equal(m.dialogs[0].planSha256,j.planSha256);
 assert.deepEqual(m.dialogs[0].plan.openModel,openChoice);
 assert.deepEqual(j.events.filter(x=>x.kind==='mac_approved').map(x=>x.details.planSha256),[j.planSha256]);
 // A different service or model is a different plan, so a different digest.
 assert.notEqual(planDigest(j.packet.spec,{...j.plan,openModel:{...openChoice,model:'other/model:free'}}),j.planSha256);
 // The runner gets exactly the plan's builder and reviewer for every task, cloud included.
 assert.equal(m.routings.length,2);
 for(const routing of m.routings)assert.deepEqual(routing,j.plan.tasks.map(({builder,reviewer,backup})=>({builder,reviewer,...(backup?{backup}:{})})));
 assert.equal(m.starts.length,1);assert.equal(j.state,'awaiting_delivery');
 // The cloud model never reviews or plans, in any plan this Mac makes.
 assert.ok(j.plan.tasks.every(x=>x.reviewer!=='cloud'));assert.equal(m.planned.length,0);
 // Usage: in the receipt and as one last event, the same bounded summary.
 const usage=j.candidate.receipt.usage;
 assert.equal(usage.format,'threadflo-hq-mac/usage/1');
 assert.deepEqual(usage.rows.map(r=>[r.task,r.role,r.provider,r.model,r.tier,r.starts,r.seconds,r.input,r.output]),[
  [1,'builder','claude',null,'subscription',1,60,1000,200],[1,'reviewer','codex',null,'subscription',1,20,500,40],
  [2,'builder','cloud','qwen/qwen3-coder:free','cloud-free',1,90,2000,600],[2,'reviewer','codex',null,'subscription',1,15,null,null],
  [3,'builder','cloud','qwen/qwen3-coder:free','cloud-free',1,30,null,null],[3,'reviewer','claude',null,'subscription',1,12,300,30]]);
 assert.deepEqual(usage.totals,{starts:6,seconds:227,input:3800,output:870,reported:4,usdEstimate:0.04});
 const events=j.events.filter(x=>x.kind==='usage');
 assert.deepEqual(events.map(x=>x.details),[usage]);
 assert.ok(JSON.stringify(usage).length<4096);
 // Sent before the result, while this Mac still held the job.
 const order=h.calls.map(([route,body])=>route==='result'?'result':body.events?.some(x=>x.kind==='usage')?'usage':null).filter(Boolean);
 assert.deepEqual(order,['usage','result']);
});

test('the cloud free tier at its limit: simple tasks go to the subscriptions in the plan, and a limit hit after approval stops a job that names no backup',async t=>{
 const lone=drill.replace(/^(Checks: .*)$/gm,'$1\nDifficulty: simple');
 // At its limit when the job is planned: no task goes to the cloud, and the plan says what it was planned around.
 const h=hq(),m=mac(t,h,{team:()=>withCloud,agents:cloudReady,usage:()=>m.out}),j=h.queue(packetFor(mixedDrill));
 m.receipts.cloud={status:'Passed'};m.out={cloud:{until:null}};
 await m.w.tick();
 assert.deepEqual(j.plan.tasks.map(x=>[x.difficulty,x.builder,x.reviewer]),[['hard','claude','codex'],['simple','codex','claude'],['simple','claude','codex']]);
 assert.deepEqual(j.plan.unavailable,['cloud']);assert.equal(j.plan.openModel,undefined);
 // The limit resets before the approval: the approved plan is still exactly the same, and runs without the cloud.
 h.approve(j);m.out={};m.clock+=61000;
 assert.match(await m.w.tick(),/result recorded/);
 assert.ok(!m.routings.at(-1).some(r=>r.builder==='cloud'));
 // The approved plan names who takes over, so a limit hit after the approval, or during the run, does not end the job.
 const c=hq(),b=mac(t,c,{team:()=>withCloud,agents:cloudReady,usage:()=>b.out}),d=c.queue(packetFor(mixedDrill));
 b.receipts.cloud={status:'Passed'};b.out={};
 await b.w.tick();c.approve(d);b.out={cloud:{until:null}};b.clock+=61000;
 const taken=[];b.during=async()=>{taken.push(b.w.exhausted({provider:'cloud'}))};
 assert.match(await b.w.tick(),/result recorded/);
 assert.ok(taken.length>0&&taken.every(x=>x===false));assert.equal(b.stops,0);assert.equal(d.events.filter(x=>x.kind==='provider_exhausted').length,0);
 // With one subscription nobody can take over. The limit is hit between the approval and the run: refused before the dialog.
 const e=hq(),o=mac(t,e,{team:()=>withCloud,agents:cloudReady,usage:()=>o.out}),l=e.queue(packetFor(lone));
 o.receipts.cloud={status:'Passed'};o.out={codex:{until:null}};
 await o.w.tick();
 assert.ok(l.plan.tasks.every(x=>x.builder==='cloud'&&!x.backup));
 assert.deepEqual(l.plan.openModel,openChoice);
 const until=o.clock+3*3600000;
 e.approve(l);o.out={cloud:{until}};o.clock+=61000;
 await o.w.tick();
 assert.equal(l.reason,'provider_exhausted');assert.equal(o.dialogs.length,0);assert.equal(o.starts.length,0);
 assert.deepEqual(l.events.filter(x=>x.kind==='provider_exhausted').map(x=>x.details),[{provider:'cloud',until:new Date(until).toISOString()}]);
 // During the run: the task stops, one event names the cloud model, and what was used so far is still reported.
 const g=hq(),n=mac(t,g,{team:()=>withCloud,agents:cloudReady,usage:()=>n.out}),k=g.queue(packetFor(lone));
 n.receipts.cloud={status:'Passed'};n.ran=ran();n.complete=false;n.out={codex:{until:null}};
 n.during=async i=>{if(i===1)n.w.exhausted({provider:'cloud'})};
 assert.match(await n.through(k),/provider exhausted/);
 assert.equal(k.state,'failed');assert.equal(k.reason,'provider_exhausted');assert.equal(n.stops,1);assert.equal(n.starts.length,1);
 assert.deepEqual(k.events.filter(x=>x.kind==='provider_exhausted').map(x=>x.details),[{provider:'cloud'}]);
 assert.deepEqual(k.events.filter(x=>x.kind==='usage').map(x=>x.details.totals.starts),[6]);
 // No builder was switched and nothing ran again.
 assert.equal(g.sent('report').filter(r=>r.state==='awaiting_plan_approval').length,1);
 assert.equal(await n.w.tick(),'Waiting for HQ jobs');assert.equal(n.starts.length,1);
 // Only the cloud at its limit, with both subscriptions fine: this Mac still claims.
 const s=hq(),u=mac(t,s,{team:()=>withCloud,agents:cloudReady,usage:()=>({cloud:{until:null}})});s.queue(packetFor(drill));
 u.receipts.cloud={status:'Passed'};
 assert.match(await u.w.tick(),/waiting for a founder/);
});

test('usage for a job planned from prose includes the one planning start, and a run that stops early still reports what it used',async t=>{
 const h=hq(),m=mac(t,h),j=h.queue(packetFor(prose));
 m.ran=ran();
 m.plan=async(request,{heartbeat})=>{m.clock+=40000;await heartbeat();return {text:drill,usage:{input:700,output:150}}};
 await m.w.tick();h.approve(j);
 // The Mac restarts before the approval is seen: the planning start is still counted, from the journal.
 m.w=m.make();m.clock+=61000;
 assert.match(await m.w.tick(),/result recorded/);
 const usage=j.candidate.receipt.usage;
 assert.deepEqual(usage.rows[0],{task:null,role:'planner',provider:'codex',model:null,tier:'subscription',starts:1,seconds:40,input:700,output:150,reported:1});
 assert.equal(usage.rows.length,7);assert.equal(usage.totals.starts,7);
 // A planner whose CLI reported nothing: seconds only, tokens null.
 const g=hq(),n=mac(t,g),k=g.queue(packetFor(prose));
 n.plan=async()=>({text:drill,usage:{input:'many'}});
 await n.through(k);
 assert.deepEqual(k.candidate.receipt.usage.rows,[{task:null,role:'planner',provider:'codex',model:null,tier:'subscription',starts:1,seconds:0,input:null,output:null,reported:0}]);
 // A run that did not finish: no receipt, and the usage event goes with the failure.
 const e=hq(),o=mac(t,e),l=e.queue(packetFor(drill));
 o.ran=ran();o.complete=false;
 await o.through(l);
 assert.equal(l.reason,'run_incomplete');assert.equal(l.candidate,null);
 assert.deepEqual(l.events.filter(x=>x.kind==='usage').map(x=>[x.details.format,x.details.totals.starts]),[['threadflo-hq-mac/usage/1',6]]);
 // No saved run to read (the stand-in runner here): no usage, and nothing is made up.
 const s=hq(),u=mac(t,s),z=s.queue(packetFor(drill));
 await u.through(z);
 assert.equal(Object.hasOwn(z.candidate.receipt,'usage'),false);assert.equal(z.events.filter(x=>x.kind==='usage').length,0);
});

// ---- Steward jobs: four read-only checks with no agent (steward.mjs).
const stewardPacket=(agent='stack-librarian',spec={})=>{const goal=randomUUID();return {goal,kind:'steward',
 spec:{objective:stewards[agent].name+'\nRead only.',priority:'normal',baseline:base,repository,ref:base,policy:stewardPolicy,agent,...spec},knowledge:{pinned:{components:[]}}}};
const found={headline:'2 open pull requests in 1 stack',rows:[{tone:'attention',title:'#7 · stale base',detail:'Base moved.',ref:'pull/7'},{tone:'info',title:'#6 · closed',detail:''}],caveats:['One call failed']};
// A simulated check. m.gh answers the readiness question; m.answer_ is what the check returns.
function checking(t,h,reply=()=>({report:found}),options={}){
 const m=mac(t,h,{steward:{ready:agent=>{m.asked.push(agent);return m.gh},
  run:async(request,context)=>{m.ran_.push(request);m.signals.push(context.signal);m.clock+=25000;await m.whileChecking?.(request);await context.heartbeat();return reply(request,context)}},...options});
 m.asked=[];m.ran_=[];m.signals=[];m.gh='';
 return m;
}

test('a steward job is planned with no agent, waits for both approvals, runs one read-only check and records its report',async t=>{
 const h=hq(),m=checking(t,h),j=h.queue(stewardPacket());
 assert.equal(await m.w.tick(),'HQ job · plan sent · waiting for a founder');
 // The plan is fixed by the packet. No planner, no objective, no dialog, nothing run.
 assert.deepEqual(j.plan,stewardPlan(j.packet.spec).plan);
 assert.equal(j.planSha256,planDigest(j.packet.spec,j.plan));
 assert.deepEqual([m.planned.length,m.prepared.length,m.dialogs.length,m.ran_.length],[0,0,0,0]);
 for(let i=0;i<3;i++){m.clock+=61000;assert.equal(await m.w.tick(),'HQ job · waiting for a founder to approve the plan')}
 assert.equal(m.ran_.length,0);
 // HQ approved, the Mac declined: nothing runs.
 const declined=h.queue(stewardPacket('findings-triage'));j.state='cancelled';j.parked=false;
 m.w=m.make();rmSync(join(m.dir,'worker-job.json'),{force:true});m.w=m.make();
 m.answer=false;
 await m.through(declined);
 assert.deepEqual([declined.state,declined.reason,m.ran_.length,m.dialogs.length],['failed','mac_declined',0,1]);
 assert.deepEqual([m.dialogs[0].steward,m.dialogs[0].assess,m.dialogs[0].count,m.dialogs[0].files],[true,undefined,1,[]]);
 // Both approvals: one check, and a report nobody has to trust.
 m.answer=true;
 for(const agent of Object.keys(stewards)){
  const k=h.queue(stewardPacket(agent));
  assert.equal(await m.through(k),'HQ job · report recorded · nothing was changed');
  assert.deepEqual(m.ran_.at(-1).agent,agent);assert.deepEqual(m.ran_.at(-1).spec,k.packet.spec);
  assert.equal(m.dialogs.at(-1).planSha256,k.planSha256);
  assert.deepEqual(k.events.filter(e=>e.kind==='mac_approved').map(e=>e.details),[{planSha256:k.planSha256}]);
  assert.equal(k.state,'awaiting_delivery');
  const {receipt:r,verdict}=k.candidate;
  assert.equal(verdict,'human_review');
  assert.deepEqual([r.format,r.kind,r.agent,r.base,r.planSha256,r.headline,r.omitted,r.withheld],[stewardReceiptFormat,'steward',agent,base,k.planSha256,found.headline,0,0]);
  assert.deepEqual(r.rows,[{tone:'attention',title:'#7 · stale base',detail:'Base moved.',ref:'pull/7'},{tone:'info',title:'#6 · closed',detail:''}]);
  assert.equal(r.ranAt,m.ran_.at(-1).ranAt);assert.match(r.ranAt,/^\d{4}-\d\d-\d\dT/);
 }
 // Nothing was built or planned: no runner, no planner, no judge, no session folder.
 assert.deepEqual([m.prepared.length,m.starts.length,m.planned.length,readdirSync(m.root)],[0,0,0,[]]);
 assert.equal(existsSync(join(m.dir,'worker-job.json')),false);
});

test('a steward job that needs gh fails plainly before a founder is asked, and again if gh went away after the approval',async t=>{
 for(const reason of ['gh_missing','gh_not_signed_in']){
  const h=hq(),m=checking(t,h),j=h.queue(stewardPacket('release-steward'));
  m.gh=reason;
  assert.equal(await m.w.tick(),'HQ job stopped · '+reason.replaceAll('_',' '));
  assert.deepEqual([j.state,j.reason,j.plan,m.dialogs.length,m.ran_.length,m.asked],['failed',reason,null,0,0,['release-steward']]);
  // gh was there when the plan was made and is gone when it comes back approved: no dialog, nothing run.
  const k=h.queue(stewardPacket('stack-librarian'));
  m.gh='';await m.w.tick();h.approve(k);m.gh=reason;m.clock+=61000;await m.w.tick();
  assert.deepEqual([k.state,k.reason,m.dialogs.length,m.ran_.length],['failed',reason,0,0]);
 }
 // A Mac whose app has no steward runner refuses with its own code. An unknown answer is never passed on as a reason.
 const h=hq(),m=mac(t,h),j=h.queue(stewardPacket());
 await m.w.tick();
 assert.deepEqual([j.state,j.reason],['failed','steward_unavailable']);
 const g=hq(),n=checking(t,g),k=g.queue(stewardPacket());
 n.gh='rm -rf';await n.w.tick();
 assert.equal(k.reason,'steward_unavailable');
});

test('a steward job obeys the same refusals: another commit, a malformed packet, a changed plan, a failed check, a founder cancel',async t=>{
 for(const [agent,spec,reason] of [['stack-librarian',{baseline:'2'.repeat(40)},'baseline_mismatch'],['stack-librarian',{repository:'https://github.com/other/repo.git'},'repository_mismatch'],
  ['stack-librarian',{policy:'read-only-assess-v1'},'packet_invalid'],['stack-librarian',{agent:'scan'},'packet_invalid'],['stack-librarian',{history:['{}']},'packet_invalid'],
  ['evaluation-steward',{history:['a\nb']},'packet_invalid']]){
  const h=hq(),m=checking(t,h),j=h.queue(stewardPacket(agent,spec));
  await m.w.tick();
  assert.deepEqual([j.state,j.reason,j.plan,m.ran_.length],['failed',reason,null,0],reason);
 }
 // A plan changed in HQ's copy is not what this Mac derives: refused, nothing run.
 const g=hq(),n=checking(t,g),k=g.queue(stewardPacket());
 await n.w.tick();
 k.plan={...k.plan,agent:'release-steward'};k.planSha256=k.approvedPlanSha256=planDigest(k.packet.spec,k.plan);
 n.clock+=61000;n.w=n.make();rmSync(join(n.dir,'worker-job.json'),{force:true});n.w=n.make();
 await n.w.tick();
 assert.deepEqual([k.reason,n.ran_.length,n.dialogs.length],['plan_mismatch',0,0]);
 // The check could not read GitHub, gave nothing, gave something that is not a report, or tripped the screen everywhere.
 for(const [reply,reason] of [[()=>({error:'The check did not finish',reason:'github_read_failed'}),'github_read_failed'],[()=>null,'steward_failed'],
  [()=>({error:'x',reason:'made_up_reason'}),'steward_failed'],[()=>({report:{headline:'x',rows:[{tone:'approved',title:'x',detail:''}]}}),'report_rejected'],
  [()=>{throw Error('boom')},'steward_failed']]){
  const h=hq(),m=checking(t,h,reply),j=h.queue(stewardPacket());
  await m.through(j);
  assert.deepEqual([j.state,j.reason,j.candidate,m.ran_.length],['failed',reason,null,1],reason);
 }
 // Private-looking text in a row is withheld and counted; the report still arrives.
 const p=hq(),o=checking(t,p,()=>({report:{headline:'One',rows:[{tone:'attention',title:'#1 · mail ops@example.com',detail:'In /Users/founder/secret'}],caveats:[]}})),l=p.queue(stewardPacket());
 await o.through(l);
 assert.deepEqual([l.candidate.receipt.rows,l.candidate.receipt.withheld],[[{tone:'attention',title:'Withheld',detail:'',}],2]);
 // A founder cancels while the check reads: it is stopped and no report is recorded.
 const c=hq(),q=checking(t,c),z=c.queue(stewardPacket());
 q.whileChecking=async()=>{z.control='cancel'};
 await q.through(z);
 assert.deepEqual([z.state,q.ran_.length,z.candidate,q.signals[0].aborted],['cancelled',1,null,true]);
});

// ---- Notifications on this Mac (worker.mjs notice, main.swift showNotice).
test('this Mac is told when a plan waits for it, when its job finishes and when it stops, and never about what a person did here',async t=>{
 const alerts=m=>m.alerts.splice(0).map(a=>[a.title,a.body,a.goal]);
 const watched=(h,options={})=>{const m=mac(t,h,{alert:a=>m.alerts.push(a),...options});m.alerts=[];return m};
 // Proposing a plan is not news here: a founder approves it in HQ. The approved plan waiting on this Mac is.
 const h=hq(),m=watched(h),j=h.queue(packetFor(drill));
 await m.w.tick();
 assert.deepEqual(alerts(m),[]);
 h.approve(j);m.clock+=61000;
 // Told to confirm before the dialog is answered, then told the result.
 m.answer=()=>{m.asked=m.alerts.map(a=>a.title);return true};
 assert.match(await m.w.tick(),/result recorded/);
 assert.deepEqual(m.asked,['Confirm the plan on this Mac']);
 const title=jobTitle(j);
 assert.equal(title,drill.split('\n')[1].replace(/^Goal:\s*/,''));
 assert.deepEqual(alerts(m),[['Confirm the plan on this Mac',title+' · approved in HQ. Nothing runs until you confirm it here.',j.goal],
  ['Result recorded',title+' · patches kept on this Mac',j.goal]]);
 // A no at this Mac is the person's own answer: the confirm request is the only notification.
 for(const answer of [false,()=>new Promise(()=>{})]){
  const d=hq(),n=watched(d),k=d.queue(packetFor(tiny));
  n.answer=answer;
  assert.match(await n.through(k),/mac declined/);
  assert.deepEqual(alerts(n).map(a=>a[0]),['Confirm the plan on this Mac']);
 }
 // A founder's pause or cancel in HQ, and a claim another Mac took, are not announced here either.
 {
  const d=hq(),n=watched(d),k=d.queue(packetFor(tiny));
  n.during=async i=>{if(i===0)k.control='cancel'};
  assert.match(await n.through(k),/cancelled by a founder/);
  assert.deepEqual(alerts(n).map(a=>a[0]),['Confirm the plan on this Mac']);
 }
 // A job that fails says why in plain words. A job this Mac could not even plan says so too.
 {
  const d=hq(),n=watched(d),k=d.queue(packetFor(tiny));
  n.complete=false;
  assert.match(await n.through(k),/run incomplete/);
  assert.deepEqual(alerts(n).map(a=>[a[0],a[1]]).at(-1),['HQ job stopped',jobTitle(k)+' · run incomplete']);
  const e=hq(),o=watched(e),l=e.queue(packetFor(drill,'2'.repeat(40)));
  await o.w.tick();
  assert.deepEqual(alerts(o),[['HQ job stopped',jobTitle(l)+' · baseline mismatch',l.goal]]);
 }
 // Out of tokens during a run: one notification, and it says so.
 {
  const d=hq(),n=watched(d),k=d.queue(packetFor(tiny));
  n.during=async i=>{if(i===1)assert.equal(n.w.exhausted({provider:'claude',until:n.clock+3600000}),true)};
  assert.match(await n.through(k),/provider exhausted/);
  assert.deepEqual(alerts(n).map(a=>[a[0],a[1]]),[['Confirm the plan on this Mac',jobTitle(k)+' · approved in HQ. Nothing runs until you confirm it here.'],
   ['Out of tokens · HQ job stopped',jobTitle(k)+' · queue it again after the reset']]);
  // With no job held, the worker does not take it: service.mjs shows the one line itself.
  assert.equal(n.w.exhausted({provider:'claude'}),false);
 }
 // A judge job: the same request to confirm, then the verdict.
 {
  const d=hq(),n=judging(t,d,{claude:says('met','met','met'),codex:says('met','met','met')},{alert:a=>n.alerts.push(a)}),k=d.queue(assessPacket());
  n.alerts=[];
  await n.through(k);
  assert.deepEqual(alerts(n),[['Confirm the plan on this Mac','Judge Purchase against its manifesto · approved in HQ. Nothing runs until you confirm it here.',k.goal],
   ['Verdict recorded','Judge Purchase against its manifesto · nothing was changed',k.goal]]);
 }
 // A notification that cannot be shown never disturbs the job.
 {
  const d=hq(),n=mac(t,d,{alert:()=>{throw Error('no notification centre')}}),k=d.queue(packetFor(tiny));
  assert.match(await n.through(k),/result recorded/);
  assert.equal(k.state,'awaiting_delivery');
 }
});

test('a notification on the Mac is a title and one short line: no prompt, path or key, and nothing for a person\'s own action',()=>{
 const goal=randomUUID();
 assert.deepEqual(notice({kind:'confirm',goal,title:'Receive 28 of 30 pieces'}),
  {title:'Confirm the plan on this Mac',body:'Receive 28 of 30 pieces · approved in HQ. Nothing runs until you confirm it here.',goal});
 assert.deepEqual(notice({kind:'failed',goal,title:'Receive 28 of 30 pieces',reason:'subscriptions_exhausted'}),
  {title:'Out of tokens · HQ job stopped',body:'Receive 28 of 30 pieces · queue it again after the reset',goal});
 for(const reason of ['mac_declined','stopped_on_mac','','Not A Code','a'.repeat(70)])assert.equal(notice({kind:'failed',goal,title:'x',reason}),null);
 assert.equal(notice({kind:'progress',goal,title:'x'}),null);
 // A title that looks like a path or a key is dropped whole; an id that is not a job id opens nothing.
 for(const leak of ['Fix /Users/mady/threadflo/lib/pay.ts','Use sk-'+'a'.repeat(30),'See /tmp/plan.txt','Token eyJ'+'a'.repeat(20)+'.x']){
  const n=notice({kind:'result',goal:'../../etc',title:leak});
  assert.deepEqual(n,{title:'Result recorded',body:'An HQ job · patches kept on this Mac'});
 }
 assert.ok(notice({kind:'result',goal,title:'x'.repeat(500)}).body.length<=150);
 // The title is one line of the prompt, as HQ shows it. The rest of the prompt never reaches a notification.
 assert.equal(jobTitle({packet:{spec:{objective:'HQ V5: objective\nGoal: Receive 28 of 30 pieces\nFiles: lib/secret.ts'}}}),'Receive 28 of 30 pieces');
 assert.equal(jobTitle({packet:{spec:{objective:'\n  Make inventory search faster.\nMore detail'}}}),'Make inventory search faster.');
 for(const nothing of [null,{},{packet:{spec:{objective:7}}},{packet:{spec:{objective:'HQ V5: objective'}}}])assert.equal(jobTitle(nothing),'');
});

test('Swift and service source: notifications are shown as text, open only HQ, and Node sends them in one shape',()=>{
 const swift=readFileSync(new URL('main.swift',import.meta.url),'utf8'),install=readFileSync(new URL('install.sh',import.meta.url),'utf8');
 const service=readFileSync(new URL('service.mjs',import.meta.url),'utf8');
 for(const text of ['import UserNotifications','final class NoticeTaps: NSObject, UNUserNotificationCenterDelegate','center.delegate = self','noticeTaps.start()',
  'requestAuthorization(options:[.alert, .sound])','msg["notice"] as? [String:Any]','noticeTaps.show(notice)','func openJob(_ goal:String?)',
  'parts.path = "/internal/control-room/map"','URLQueryItem(name:"job", value:goal)','content.title = String(title.prefix(80))','content.body = String(body.prefix(240))'])
  assert.ok(swift.includes(text),text);
 // A clicked notification opens the configured HQ origin and a job id. Nothing from the notification is run or opened as an address.
 const shown=swift.slice(swift.indexOf('func show(_ notice'),swift.indexOf('func userNotificationCenter'));
 assert.ok(shown.length>200&&!/NSWorkspace|Process\(|URL\(|baseURL/.test(shown));
 const opened=swift.slice(swift.indexOf('func openJob'),swift.indexOf('@objc func toggleAccept'));
 assert.deepEqual(opened.match(/NSWorkspace\.shared\.open\([a-z]+\)/g),['NSWorkspace.shared.open(url)']);
 assert.ok(swift.includes('guard let base = baseURL, let goal = goal, UUID(uuidString:goal) != nil,'));
 assert.ok(install.includes('-framework UserNotifications'));
 // Node sends {notice:{title,body,goal?}} from two places only: a job's own notice and the out-of-tokens line.
 assert.equal(service.split('send({notice').length-1,2);
 assert.ok(service.includes('alert:notice=>send({notice})'));
 // Braces, brackets and parentheses still pair up outside strings and comments.
 const code=swift.replace(/"(?:\\.|[^"\\\n])*"/g,'""').replace(/\/\/[^\n]*/g,'');
 for(const [a,b] of ['{}','()','[]'])assert.equal(code.split(a).length,code.split(b).length,a+b);
});

// ---- This Mac follows HQ's version (follow.mjs), so a merge does not strand a job.
const newer='4'.repeat(40);
test('a job for a newer HQ version moves this Mac there first, both before the plan and after the approval',async t=>{
 const h=hq();let m;m=mac(t,h,{local:{revision:()=>m?.revision??base,hasSpace:()=>true,follow:async commit=>{m.followed.push(commit);m.revision=commit;return ''}}});
 m.followed=[];m.revision=newer;
 const j=h.queue(packetFor(tiny));
 await m.w.tick();
 assert.equal(j.state,'awaiting_plan_approval');assert.deepEqual(m.followed,[base]);
 assert.ok(m.states.includes('HQ job · updating this Mac to HQ\'s version'));
 // Another merge moves the checkout while the founder decides. The approved plan is still for its own commit.
 h.approve(j);m.revision=newer;m.clock+=61000;
 await m.w.tick();
 assert.deepEqual(m.followed,[base,base]);assert.equal(m.dialogs.length,1);assert.equal(m.starts.length,1);assert.equal(j.state,'awaiting_delivery');
 // Already there: nothing is asked for.
 const k=h.queue(packetFor(tiny));await m.w.tick();assert.equal(m.followed.length,2);assert.equal(k.state,'awaiting_plan_approval');
});
test('when this Mac cannot move, the job stops with the reason and nothing is planned; a job for another repository never moves it',async t=>{
 for(const [why,reason] of [['checkout_changed','checkout_changed'],['baseline_not_on_main','baseline_not_on_main'],['something else','update_failed']]){
  const h=hq();let m;m=mac(t,h,{local:{revision:()=>m?.revision??base,hasSpace:()=>true,follow:async()=>why}});m.revision=newer;
  const j=h.queue(packetFor(tiny));await m.w.tick();
  assert.deepEqual([j.state,j.reason,m.dialogs.length,m.starts.length],['failed',reason,0,0]);
 }
 const h=hq();let m;m=mac(t,h,{local:{revision:()=>m?.revision??base,hasSpace:()=>true,follow:async()=>assert.fail('moved')}});m.revision=newer;
 const packet=packetFor(tiny);packet.spec.repository='https://github.com/other/repo.git';
 const j=h.queue(packet);await m.w.tick();assert.equal(j.reason,'repository_mismatch');
});
test('a founder can cancel while this Mac is updating',async t=>{
 const h=hq();let m,j;m=mac(t,h,{local:{revision:()=>m?.revision??base,hasSpace:()=>true,follow:async commit=>{j.control='cancel';m.revision=commit;return ''}}});m.revision=newer;
 j=h.queue(packetFor(tiny));await m.w.tick();
 assert.equal(j.state,'cancelled');assert.equal(j.plan,null);assert.equal(m.starts.length,0);
});

// ---- Small jobs without a click (size.mjs). The switch is this Mac's own; HQ and the plan cannot turn it on.
test('with the switch off, a small job asks exactly as before',async t=>{
 const h=hq(),m=mac(t,h),j=h.queue(packetFor(tiny));
 assert.match(await m.through(j),/result recorded/);
 assert.equal(m.dialogs.length,1);
 assert.deepEqual(j.events.find(e=>e.kind==='mac_approved').details,{planSha256:j.planSha256});
});
test('with the switch on, a small approved job starts by itself, says so, and is still bound to the plan',async t=>{
 const h=hq(),alerts=[];let began=0;
 const m=mac(t,h,{small:()=>true,started:()=>{began++},alert:n=>alerts.push(n)}),j=h.queue(packetFor(tiny));
 // Not before a founder approves.
 await m.through(j,false);
 assert.deepEqual([m.starts.length,m.dialogs.length,j.state],[0,0,'awaiting_plan_approval']);
 h.approve(j);m.clock+=61000;
 assert.match(await m.w.tick(),/result recorded/);
 assert.deepEqual([m.dialogs.length,m.starts.length,began,j.state],[0,1,1,'awaiting_delivery']);
 assert.deepEqual(j.events.find(e=>e.kind==='mac_approved').details,{planSha256:j.planSha256,automatic:true});
 assert.equal(alerts[0].title,'Small job started');
 assert.match(alerts[0].body,/without a click/);
 assert.ok(!alerts.some(a=>/Confirm the plan/.test(a.title)));
});
test('with the switch on, a big job still asks once, and no means no',async t=>{
 const h=hq(),m=mac(t,h,{small:()=>true}),big=h.queue(packetFor(drill));
 m.answer=false;
 assert.match(await m.through(big),/mac declined/);
 assert.deepEqual([m.dialogs.length,m.starts.length,big.reason],[1,0,'mac_declined']);
 const again=h.queue(packetFor(drill.replace('Goal: ','Goal: Again ')));
 m.answer=true;
 await m.through(again);
 assert.deepEqual([m.dialogs.length,m.starts.length],[2,1]);
 assert.deepEqual(Object.keys(again.events.find(e=>e.kind==='mac_approved').details),['planSha256']);
});
test('an automatic start never skips the digest, a pause, or a different plan',async t=>{
 // HQ returns another plan than the one this Mac derives.
 const h=hq(),m=mac(t,h,{small:()=>true}),j=h.queue(packetFor(tiny));
 await m.w.tick();h.approve(j);
 j.plan={...j.plan,boundary:'Anything goes.'};j.planSha256=j.approvedPlanSha256=planDigest(j.packet.spec,j.plan);
 m.w=m.make();rmSync(join(m.dir,'worker-job.json'),{force:true});m.w=m.make();
 await m.w.tick();
 assert.deepEqual([m.starts.length,j.reason],[0,'plan_mismatch']);
 // A founder pauses right after approving.
 const h2=hq(),m2=mac(t,h2,{small:()=>true}),k=h2.queue(packetFor(tiny));
 await m2.w.tick();h2.approve(k);m2.clock+=61000;
 const real=h2.call;let claimed=false;
 h2.call=async(r,b)=>{if(claimed&&r==='heartbeat')k.control='cancel';const v=await real(r,b);if(r==='claim'&&v.job)claimed=true;return v};
 m2.w=m2.make();await m2.w.tick();
 assert.equal(m2.starts.length,0);
 assert.equal(k.state,'cancelled');
});
test('Stop in the menu ends an automatic job',async t=>{
 const h=hq(),m=mac(t,h,{small:()=>true}),j=h.queue(packetFor(tiny));
 m.during=i=>{if(i===1)m.w.stop()};
 assert.match(await m.through(j),/stopped on mac/);
 assert.deepEqual([m.dialogs.length,m.stops>0,j.reason],[0,true,'stopped_on_mac']);
});
