// The shared HQ worker queue (docs/architecture/hq-shared-worker.md).
// A job runs only after BOTH a founder approved the exact plan digest in HQ AND a
// person confirmed that same digest on this Mac. Text from HQ is never executed.
// It can reach an agent only as the objective text of a plan that passed the
// app's own compile() rules, through the existing fixed V5 wrapper, after both
// approvals. No patch text leaves this Mac.
import {readFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {planDigest,sha256} from './digest.mjs';
import {compile} from './objective.mjs';
import {Stop,write} from './handoff.mjs';
import {privateText,bundle,valid} from './sync.mjs';

export const format='threadflo-hq-mac/v5-objective/1';
export const header='HQ V5: objective\n';
const digest=/^[0-9a-f]{64}$/;
// HQ rejects any plan, event or receipt that matches this (profiles.mjs
// containsPrivateMaterial). Screen here first so a refusal is never a surprise.
const hqPrivate=/(?:\/Users\/|\/private\/|\/home\/|\/var\/folders\/|\/tmp\/|sk-[A-Za-z0-9_-]{24,}|eyJ[A-Za-z0-9_-]{12,}\.)/;
const unsafe=text=>privateText(text)||hqPrivate.test(text);
export function screened(text,limit=300){
 if(typeof text!=='string')return '';
 const t=text.replace(/[\x00-\x1f\x7f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g,' ').trim().slice(0,limit);
 return t&&!unsafe(t)?t:'';
}
export class Refuse extends Error{
 constructor(reason,detail=''){super(reason);this.reason=reason;this.detail=detail}
}
const label=c=>c.mode==='cases'?c.fn+' · '+c.rows.length+' cases':c.mode;

// Packet to plan. A packet is {goal, spec, knowledge}. spec comes from intake()
// in scripts/engineering-control-plane/phase4/contracts.mjs: objective, priority,
// baseline, repository, ref, policy, budget and digests. It names no files and no
// checks, and this app can only run exact files with fixed checks. So the one
// packet this Mac can run is one whose objective IS a V5 objective, as a founder
// would paste it from the clipboard. Anything else is refused with a reason code.
// Nothing is guessed: no files, checks or components are invented here.
export function packetPlan(packet,{base,repository}){
 const spec=packet?.spec;
 if(!spec||typeof spec!=='object'||Array.isArray(spec))throw new Refuse('packet_invalid');
 if(spec.repository!==repository)throw new Refuse('repository_mismatch');
 if(typeof spec.baseline!=='string'||spec.baseline!==base)throw new Refuse('baseline_mismatch');
 const text=spec.objective;
 if(typeof text!=='string'||!text.startsWith(header))throw new Refuse('packet_unsupported');
 let c;
 try{c=compile(text,base)}catch(e){throw new Refuse('objective_rejected',e instanceof Stop?e.message:'')}
 // The handoff pins the Living Map components the session covers. Stay inside them.
 const pinned=packet.knowledge?.pinned?.components;
 if(!Array.isArray(pinned)||!c.groups.every(g=>pinned.includes(g.component)))throw new Refuse('component_out_of_scope');
 const tasks=c.groups.flatMap(g=>g.tasks.map(t=>({component:g.component,order:g.independent?'independent':'ordered',
  files:t.files,checks:label(t.checks),builder:t.builder,reviewer:t.reviewer,instructions:t.task.split('\n').slice(1).join('\n')})));
 // Strings only: the digest is over JSON text, and numbers invite drift.
 return {format,base:c.base,key:c.key,goal:c.goal,objective:text,tasks,
  limits:{sessions:String(c.groups.length),tasks:String(c.count),starts:String(c.count*2),maxStarts:String(c.count*6),corrections:'2',minutes:'45'},
  boundary:'Isolated clones under ~/Threadflo-HQ-sessions with no remote. No push, merge or deployment. Patches stay on this Mac.'};
}

// The candidate HQ records: digests, ids, paths, verdicts and a test summary.
// Read from the verified local records only. No patch text.
export function receipt({root,id,spec,planSha256,starts=0,evidence=bundle}){
 const rows=evidence(root,{id,type:'objective'},false);
 const saved=JSON.parse(readFileSync(join(root,'objective-'+id,'objective.json'),'utf8'));
 if(saved.id!==id||saved.status!=='Founder review'||!rows.length||rows.some(r=>r.state!=='review'))throw new Stop('Incomplete evidence.');
 const patches=[],parts=[];
 for(const row of rows)for(const r of row.rounds){
  if(Object.hasOwn(r,'patch')||!valid(row.session)||!digest.test(r.sha256))throw new Stop('Unexpected evidence.');
  const place=[row.session,'task-'+r.task,'round-'+r.round,'draft.patch'];
  const bytes=readFileSync(join(root,...place));
  if(sha256(bytes)!==r.sha256)throw new Stop('Patch changed.');
  parts.push(bytes);
  patches.push({session:row.session,component:row.component,task:r.task,round:r.round,files:r.files,sha256:r.sha256,
   builder:r.builder,reviewer:r.reviewer,verdict:r.verdict,tests:r.tests,path:'~/Threadflo-HQ-sessions/'+place.join('/')});
 }
 const cases=rows.reduce((n,r)=>n+r.cases,0),staticOnly=rows.reduce((n,r)=>n+r.staticOnly,0);
 // One digest for the whole patch set: SHA-256 of the saved draft.patch files, concatenated in the order listed.
 const artifactSha256=sha256(Buffer.concat(parts));
 const tree=saved.combined?.tree||'';
 const verificationKey=sha256(JSON.stringify({source:spec.baseline,repository:spec.repository,artifact:artifactSha256,
  inputs:{planSha256,tree,patches:patches.map(p=>p.sha256),cases,staticOnly}}));
 const body={format:'threadflo-hq-mac/receipt/1',objective:id,base:saved.plan.base,planSha256,tree,
  artifact:'SHA-256 of the saved draft.patch files, concatenated in the order listed',
  sessions:rows.map(r=>({id:r.session,component:r.component,state:r.state})),patches,
  tests:{cases,staticOnly,summary:cases+' example checks passed · '+staticOnly+' static only. Application integration untested.'},
  starts,kept:'Patches stay on this Mac under ~/Threadflo-HQ-sessions/. No patch text is sent to HQ.'};
 if(unsafe(JSON.stringify(body))){
  // A file name tripped a screen. Keep the digests, withhold the names.
  for(const p of body.patches){p.files=p.files.map(f=>'withheld '+sha256(f).slice(0,12));p.path='withheld'}
  if(unsafe(JSON.stringify(body)))throw new Stop('Receipt withheld.');
 }
 // Behaviour checks ran on every patch, or a person must look.
 return {artifactSha256,verificationKey,verdict:cases>0&&staticOnly===0?'ready':'human_review',receipt:body};
}

export function worker({dir,root,repository,call,confirm,objectives,local,receipts,agents=()=>({claude:'ready',codex:'ready'}),
 pending=()=>false,allow=()=>{},notify=()=>{},evidence=bundle,now=Date.now,
 confirmMs=30*60000,parkedMs=60000,beatMs=20000,graceMs=75000,progressMs=15000,
 pause=ms=>new Promise(r=>setTimeout(r,ms))}){
 const file=join(dir,'worker-job.json');
 // The only state kept between ticks: which claim this Mac holds or waits on.
 let job=null,active=false,halt=null,lastBeat=0,lastOk=0,lastProgress=0,progressed=0;
 try{job=JSON.parse(readFileSync(file,'utf8'))}catch(e){if(e.code!=='ENOENT')job=null}
 if(job&&!(valid(job.goal)&&Number.isSafeInteger(job.fence)&&Number.isSafeInteger(job.seq)))job=null;
 function save(next){job=next;if(next)write(file,next);else rmSync(file,{force:true})}
 const claim=()=>({goal:job.goal,fence:job.fence});
 const seq=()=>{const n=job.seq;save({...job,seq:n+1});return n};
 const report=body=>call('report',{...claim(),...body});
 const say=text=>{notify(text);return text};
 function unready(){
  try{if(!/^[a-f0-9]{40}$/.test(local.revision()))return 'check the installed branch'}catch{return 'check the installed branch'}
  const r=receipts(),a=agents();
  if(!['claude','codex'].every(p=>r[p]?.status==='Passed'))return 'verify Claude and Codex first';
  if(!['claude','codex'].every(p=>a[p]==='ready'))return 'check both CLI logins';
  if(!local.hasSpace())return 'low disk space';
  if(pending())return 'finish pending local work first';
  return '';
 }
 // Stop the run through the app's own stop path. Never restarted from here.
 function stopNow(why){if(halt)return;halt=why;objectives.stop()}
 // A heartbeat answer, from this module or from the Swift background timer.
 function observe(reply,key){
  if(!job||!['held','running'].includes(job.phase))return;
  if(key&&(key.goal!==job.goal||key.fence!==job.fence))return;
  if(reply?.error==='stale_claim'){stopNow('stale');return}
  if(reply?.error)return;
  lastOk=now();
  if(reply?.control==='pause'||reply?.control==='cancel')stopNow(reply.control);
 }
 async function beat(force=false){
  if(!job||!['held','running'].includes(job.phase)||halt)return;
  if(!force&&now()-lastBeat<beatMs)return;
  lastBeat=now();
  const key=claim();
  try{observe(await call('heartbeat',key),key)}
  catch(e){
   if(e.code==='stale_claim')stopNow('stale');
   // Fail closed: never continue work that cannot be reported.
   else if(now()-lastOk>graceMs)stopNow('unreachable');
  }
 }
 async function fail(reason,detail=''){
  const text=screened(detail),held=job;
  for(let attempt=0;held&&attempt<2;attempt++){
   try{await report({state:'failed',reason,...(text?{events:[{seq:seq(),kind:'failed',details:{reason,detail:text}}]}:{})});break}
   catch(e){if(e.code||attempt)break;await pause(1500)}
  }
  save(null);
  return say('HQ job stopped · '+reason.replaceAll('_',' '));
 }
 async function acknowledge(control){
  const state=control==='cancel'?'cancelled':'paused';
  try{await report({state,events:[{seq:seq(),kind:'stopped',details:{control}}]})}catch{}
  save(null);
  return say('HQ job '+state+' by a founder');
 }
 function halted(){
  const why=halt;halt=null;
  // A stale claim means another fence owns the job. Stop and say nothing more to HQ.
  if(why==='stale'){save(null);return say('HQ job · claim lost · stopped')}
  if(why==='pause'||why==='cancel')return acknowledge(why);
  return fail(why==='mac'?'stopped_on_mac':'hq_unreachable');
 }
 // HQ refused a step. Find out why from a fresh heartbeat and stop accordingly.
 async function refused(e){
  if(e.code==='stale_claim'){halt='stale';return halted()}
  if(e.code==='control_pending'){await beat(true);if(halt)return halted()}
  return fail(['approval_required','mac_approval_required','stale_plan','invalid_transition'].includes(e.code)?e.code:'hq_refused');
 }
 function refusal(e){
  if(e instanceof Refuse)return [e.reason,e.detail];
  if(e instanceof Stop)return ['preflight_failed',e.message];
  return ['planning_failed',''];
 }
 async function derive(packet){
  const plan=packetPlan(packet,{base:local.revision(),repository});
  allow(plan.tasks.map(t=>t.component));
  // The app's own preflight: scope, pending work, verified agents, earlier receipt.
  return {plan,offer:await objectives.prepare(plan.objective)};
 }
 async function propose(j){
  let plan;
  try{({plan}=await derive(j.packet))}catch(e){return fail(...refusal(e))}
  const mine=planDigest(j.packet.spec,plan);
  let reply;
  try{reply=await report({state:'awaiting_plan_approval',plan,events:[{seq:seq(),kind:'plan_proposed',details:{planSha256:mine}}]})}
  catch(e){
   if(e.code==='stale_claim'){save(null);return say('HQ job · claim lost')}
   if(e.code==='control_pending'){await beat(true);if(halt)return halted()}
   if(e.code)return fail(e.status===400?'plan_rejected_by_hq':'hq_refused');
   throw e;
  }
  // HQ hashed something other than what this Mac sent. Do not wait on it.
  if(reply?.parked!==true||reply.planSha256!==mine){save(null);return say('HQ job · plan digest mismatch · not waiting')}
  save({...job,phase:'waiting',planSha256:mine,checked:now()});
  return say('HQ job · plan sent · waiting for a founder');
 }
 async function parked(){
  if(now()-job.checked<parkedMs)return 'HQ job · waiting for a founder to approve the plan';
  let r;
  try{r=await call('heartbeat',claim())}
  catch(e){
   // Paused, cancelled or taken by another Mac. Nothing to stop: nothing ran.
   if(e.code==='stale_claim'){save(null);return say('HQ job · no longer waiting')}
   throw e;
  }
  if(r?.parked!==true||r.state!=='awaiting_plan_approval'||r.planSha256!==job.planSha256){save(null);return say('HQ job · no longer waiting')}
  save({...job,checked:now()});
  if(r.approvedPlanSha256!==r.planSha256)return 'HQ job · waiting for a founder to approve the plan';
  const why=unready();
  if(why)return 'HQ plan approved · '+why;
  const {job:next}=await call('claim',{repository});
  if(!next)return 'HQ plan approved · claiming';
  return take(next);
 }
 async function approved(j){
  // Recompute from what HQ returned. Both digests must be this one.
  let mine='';
  try{mine=planDigest(j.packet?.spec,j.plan)}catch{}
  if(!digest.test(mine)||mine!==j.planSha256||mine!==j.approvedPlanSha256)return fail('digest_mismatch');
  save({...job,planSha256:mine});
  let plan,offer;
  try{
   ({plan,offer}=await derive(j.packet));
   // The approved plan must be exactly what this checkout derives from the packet.
   if(!isDeepStrictEqual(plan,j.plan))throw new Refuse('plan_mismatch');
   objectives.defer(offer.token,now()+confirmMs+120000);
  }catch(e){return fail(...refusal(e))}
  say('HQ job · confirm the plan on this Mac');
  let yes=false,waiting=true;
  const closing=new AbortController();
  const ask=Promise.resolve().then(()=>confirm({goal:j.goal,plan:j.plan,planSha256:mine,files:plan.tasks.flatMap(t=>t.files),
   limits:plan.limits,preview:offer.preview,requests:offer.jobs.map(x=>x.request),count:offer.count},closing.signal)).then(v=>v===true,()=>false);
  // Keep the lease while a person reads. A pause, cancel or lost claim closes the dialog.
  const limit=(async()=>{for(const end=now()+confirmMs;waiting&&now()<end&&!halt;){await pause(1000);await beat()}return false})();
  yes=await Promise.race([ask,limit]);
  waiting=false;closing.abort();
  if(halt)return halted();
  // No, a closed dialog and a timeout are the same answer. Nothing runs.
  if(yes!==true)return fail('mac_declined');
  await beat(true);
  if(halt)return halted();
  let recorded;
  try{({recorded}=await report({events:[{seq:seq(),kind:'mac_approved',details:{planSha256:mine}}]}))}
  catch(e){return refused(e)}
  if(recorded!==1)return fail('mac_approval_unrecorded');
  try{if((await report({state:'running'}))?.state!=='running')return fail('hq_refused')}
  catch(e){return refused(e)}
  save({...job,phase:'running'});
  return run(j,offer,mine);
 }
 async function run(j,offer,mine){
  say('HQ job · running the approved plan');
  lastProgress=0;progressed=0;
  let result,error;
  try{
   // Corrections are fixed by the approved plan: two per task, as the plan's limits say.
   result=await objectives.start(offer.token,true,{maxRepairs:2,heartbeat:async()=>{await beat();if(halt)throw new Stop('Stopped by HQ.')}});
  }catch(e){error=e}
  if(halt)return halted();
  if(error)return fail(error instanceof Stop?'run_refused':'run_failed',error instanceof Stop?error.message:'');
  if(!result?.complete)return fail('run_incomplete',result?.message);
  let candidate;
  try{candidate=receipt({root,id:result.id,spec:j.packet.spec,planSha256:mine,starts:result.starts,evidence})}
  catch{return fail('evidence_invalid')}
  for(let attempt=0;;attempt++){
   try{
    await call('result',{...claim(),candidate});
    save(null);
    return say('HQ job · result recorded · patches kept on this Mac');
   }catch(e){
    if(e.code)return refused(e);
    if(attempt>=2)return fail('hq_unreachable');
    await pause(1500);await beat(true);
    if(halt)return halted();
   }
  }
 }
 async function take(j){
  if(!valid(j?.goal)||!Number.isSafeInteger(j.fence)||j.fence<1)return say('HQ job ignored · malformed claim');
  save({goal:j.goal,fence:j.fence,phase:'held',seq:1,planSha256:null});
  halt=null;lastOk=lastBeat=now();
  if(j.control==='pause'||j.control==='cancel')return acknowledge(j.control);
  if(j.state==='claimed')return propose(j);
  if(j.state==='awaiting_plan_approval')return approved(j);
  return fail('unexpected_state');
 }
 async function tick(){
  if(active)return 'HQ job · busy';
  active=true;
  try{
   // A claim held when this process last died. No run is resumed or repeated.
   if(job&&job.phase!=='waiting'){
    if(job.phase==='running')try{await report({state:'failed',reason:'interrupted'})}catch{}
    save(null);
   }
   if(job)return await parked();
   const why=unready();
   if(why)return 'HQ jobs paused · '+why;
   const {job:next}=await call('claim',{repository});
   if(!next)return 'Waiting for HQ jobs';
   return await take(next);
  }finally{active=false}
 }
 // Bounded, screened progress. Dropped rather than delayed.
 function progress(text){
  const line=screened(text,160);
  if(!line||job?.phase!=='running'||halt||progressed>=200||now()-lastProgress<progressMs)return;
  lastProgress=now();progressed++;
  report({events:[{seq:seq(),kind:'progress',details:{text:line}}]}).catch(e=>{if(e.code==='stale_claim')stopNow('stale')});
 }
 return {tick,beat,observe,progress,
  stop(){if(job&&['held','running'].includes(job.phase))stopNow('mac')},
  get lease(){return job&&['held','running'].includes(job.phase)&&!halt?claim():null},
  get phase(){return job?.phase||'idle'},get busy(){return active}};
}
