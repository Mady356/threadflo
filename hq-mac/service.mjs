import {SITE_FEATURES,retired,siteCall} from './site.mjs';
import {ledger,components} from './ledger.mjs';
import {worker,team,participants} from './worker.mjs';
import {recovery} from './recovery.mjs';
import {coordinator} from './objective.mjs';
import {Stop} from './handoff.mjs';
import {createInterface} from 'node:readline';
import {join} from 'node:path';
import {homedir} from 'node:os';
import {existsSync,readFileSync} from 'node:fs';
import {write} from './handoff.mjs';
import {verifier,providers} from './checks.mjs';
import * as local from './agents.mjs';
process.umask(0o077);
// The repository every packet must name. agents.mjs already refuses any other checkout.
const repository='https://github.com/Mady356/threadflo.git';
const idle='Ready · HQ jobs paused';
const dir=join(homedir(),'Library/Application Support/Threadflo HQ'),root=join(homedir(),'Threadflo-HQ-sessions');
const send=value=>process.stdout.write(JSON.stringify(value)+'\n');
let exiting=false,seq=0,ready={},nextProbe=0,timer,running=false,accepting=false,enrolled=false;
// Network calls go to Swift, which owns the base URL, the device secret and the
// access token. This process names one of four worker routes and a JSON body. It
// never sees a credential. The body travels as text so key order is kept for the
// plan digest, and Swift returns the reply bytes untouched for the same reason.
const waiting=new Map();
function rpc(route,body){
 return new Promise((resolve,reject)=>{
  const n=++seq;
  const timeout=setTimeout(()=>{waiting.delete(n);reject(Error('timeout'))},route==='claim'?40000:25000);
  waiting.set(n,msg=>{
   clearTimeout(timeout);waiting.delete(n);
   if(msg.status===200)resolve(msg.data);
   // Only a definite answer from HQ carries a code. Anything else is "unreachable".
   else reject(Object.assign(Error('Unavailable'),{status:msg.status,...([400,404,409].includes(msg.status)&&typeof msg.data?.error==='string'?{code:msg.data.error}:{})}));
  });
  send({n,route,payload:JSON.stringify(body)});
 });
}
// Verification and V5 objectives record their sessions on this Mac. No site.
const sessions=ledger({file:join(dir,'local-sessions.json')});
const checks=verifier({dir,call:sessions.call,preflight:local.preflight,run:local.verifyCLI,notify:checking=>send({checking})});
let jobs;
const objectives=coordinator({dir,root,repo:process.cwd(),call:sessions.call,local,receipts:()=>checks.last(),
 notify:state=>{send({objectiveState:state});jobs?.progress(state)}});
const retries=recovery({dir,root,repo:process.cwd(),local,receipts:()=>checks.last(),notify:state=>send({objectiveState:state})});
// Which agents build, review and plan HQ jobs on this Mac. A person picks it in the
// menu while HQ jobs are paused. HQ cannot change it: it only sees it in the plan.
const teamFile=join(dir,'hq-team.json');
let crew=(()=>{try{return team(JSON.parse(readFileSync(teamFile,'utf8')))}catch{return team(null)}})();
// The on-Mac approval. Swift shows the existing V5 dialog with this exact text.
let asked=0,confirmed=false;
const asks=new Map();
function confirm(request,signal){
 return new Promise(resolve=>{
  const id=++asked,{plan,limits}=request;
  asks.set(id,ok=>{asks.delete(id);if(ok)confirmed=true;resolve(ok)});
  signal?.addEventListener('abort',()=>{if(asks.delete(id)){send({confirmCancel:id});resolve(false)}});
  const planned=plan.origin==='planned';
  send({confirm:{id,goal:request.goal,digest:request.planSha256,count:request.count,planned,text:[
   ...(planned?['Planned on this Mac by '+plan.planner+' (one read-only start) from the prose goal below. Check that the objective does what the goal asks.',
    '\nProse goal from HQ\n\n'+plan.prose,'']:[]),
   request.preview,
   '\nFiles\n'+request.files.join('\n'),
   '\nLimits\n'+limits.sessions+' sessions · '+limits.tasks+' tasks · '+limits.starts+' starts, up to '+limits.maxStarts+' with '+limits.corrections+' corrections per task · '+limits.minutes+' minutes'+(limits.planningStarts?' · '+limits.planningStarts+' planning start already used':''),
   '\n'+plan.boundary,'\nExact objective approved in HQ\n\n'+plan.objective,'\nExact session requests\n\n'+request.requests.join('\n\n')].join('\n')}});
 });
}
const locks=['objective-pending.json','pending.json','verification-pending.json','review-pending.json'];
jobs=worker({dir,root,repository,call:rpc,confirm,objectives,local,receipts:()=>checks.last(),agents:()=>ready,team:()=>crew,
 planner:({provider,prompt,base},{signal})=>local.planObjective(provider,prompt,base,signal),
 pending:()=>locks.some(f=>existsSync(join(dir,f))),allow:list=>sessions.expect(list),notify:jobState=>send({jobState})});
let lease='null';
setInterval(()=>{
 // Swift keeps the lease alive on its own timer too, for when this process is busy in Git.
 const now=JSON.stringify(jobs.lease);
 if(now!==lease){lease=now;send({lease:jobs.lease})}
 void jobs.beat();
},2000).unref();
let objectiveMode=false,verifying=false;
// Features of the retired site. See site.mjs.
let site=null;
if(SITE_FEATURES){
 const [{desk},{outbox},{planner},{autopilot}]=await Promise.all([import('./operations.mjs'),import('./sync.mjs'),import('./planner.mjs'),import('./loops.mjs')]);
 const options={dir,root,repo:process.cwd(),local,call:siteCall};
 const box=outbox(options),plans=planner(options);
 const remember=ref=>{try{box.add(ref)}catch{send({syncState:'Check local archive · sync pending'})}};
 const desk7=desk({...options,receipts:()=>checks.last(),objectives,remember,notify:objectiveState=>send({objectiveState})});
 const loops8=autopilot({...options,desk:desk7,objectives,remember,authorize:loopJob=>send({loopJob}),notice:loopNotice=>send({loopNotice})});
 site={box,plans,remember,desk7,loops8};
}
async function handleObjective(msg){
 if(objectiveMode||verifying||exiting||accepting){send({objectiveEnd:'Pause HQ jobs first.'});return}
 objectiveMode=true;clearTimeout(timer);
 try{
  while(running&&!exiting)await new Promise(r=>setTimeout(r,60));
  clearTimeout(timer);
  if(exiting||accepting||checks.pending()||jobs.lease)throw new Stop('Wait for the current work to finish.');
  if(msg.loopPreview===true||msg.loopStart||msg.deskPreview===true||msg.deskStart||msg.planPreview===true){
   if(!site)throw new Stop(retired);
   if(msg.loopPreview)send({objectiveOffer:await site.loops8.prepare()});
   else if(msg.loopStart)send({objectiveEnd:await site.loops8.start(msg.loopStart),loopFinished:true});
   else if(msg.deskPreview)send({objectiveOffer:{...await site.desk7.prepare(),desk:true}});
   else if(msg.deskStart)send({objectiveEnd:await site.desk7.execute(msg.deskStart,msg.repairs)});
   else throw new Stop(retired);
  }else if(msg.reviewPreview!==undefined){
   send({reviewOffer:retries.prepare(msg.reviewPreview,msg.continuation===true)});
  }else if(msg.reviewStart){
   const result=await retries.run(msg.reviewStart,msg.continuation===true);
   site?.remember({id:result.id,type:msg.continuation?'continuation':'review'});
   send({objectiveEnd:result.message});
  }else if(msg.objectivePreview!==undefined){
   // The founder at this Mac supplies the text and reviews the exact scope before anything starts.
   sessions.expect(components(msg.objectivePreview));
   send({objectiveOffer:await objectives.prepare(msg.objectivePreview)});
  }else{
   const result=await objectives.start(msg.objectiveStart,msg.repairs);
   site?.remember({type:'objective',id:result.id});
   send({objectiveEnd:result.message,reportId:result.id});
  }
 }catch(e){send({loopFinished:!!(msg.loopPreview||msg.loopStart),objectiveEnd:e instanceof Stop?e.message:'Check the installed branch and the local session folders.'})}
 finally{objectiveMode=false;nextProbe=0;if(!exiting)void loop()}
}
async function verify(provider,id){
 if(!providers.includes(provider)||accepting||verifying||exiting){
  send({outcome:'Pause HQ jobs before checking'});return;
 }
 verifying=true;clearTimeout(timer);
 let outcome='Check incomplete. Inspect the local verification record.';
 try{
  // A periodic poll can be in flight when the menu is clicked.
  while(running&&!exiting)await new Promise(resolve=>setTimeout(resolve,100));
  if(exiting||accepting)return;
  outcome=await checks.start(provider,id);
 }catch{outcome=checks.pending()?'Check interrupted. It will be settled without another run.':'Check failed. Confirm sign-in, disk space and branch.'}
 finally{
  verifying=false;send({outcome,checks:checks.last()});nextProbe=0;void loop();
 }
}
// The only source of work from HQ is the worker queue: one claimed job at a time,
// planned here, approved by a founder in HQ and confirmed again on this Mac.
async function loop(){
 if(exiting||running||verifying||objectiveMode)return;
 running=true;
 let state,base='',delay=9000;
 try{
  try{base=local.revision().slice(0,10)}catch{}
  if(retries.pending){accepting=false;send({objectiveEnd:retries.interrupted(),paused:true})}
  if(objectives.pending){
   accepting=false;
   const result=await objectives.recover();
   send({objectiveEnd:result.message,reportId:result.id,paused:true});
  }
  if(checks.pending()){
   const outcome=await checks.recover();
   if(outcome)send({outcome,checks:checks.last()});
  }
  if(!base)state='Check original branch';
  else if(!accepting){state=idle;delay=60000}
  else if(!enrolled){state='Not enrolled · HQ jobs unavailable';delay=60000}
  else{
   if(Date.now()>=nextProbe){ready=local.probe(participants(crew));nextProbe=Date.now()+300000}
   confirmed=false;
   state=await jobs.tick();
   // A person confirmed a job in this tick: release the menu, as an objective does when it ends.
   if(confirmed)send({objectiveEnd:state});
   // The claim is a long poll, so an idle Mac asks again at once. A parked plan or an unready Mac waits.
   delay=jobs.phase==='waiting'||state.startsWith('HQ jobs paused')?15000:1000;
  }
 }catch(e){
  state=[401,403].includes(e.status)?'Enrol this Mac in HQ':'HQ unreachable · retrying';
  delay=20000;
 }finally{
  send({state,ready,base,checks:checks.last(),team:crew});
  running=false;timer=setTimeout(loop,delay);
 }
}
function shutdown(){if(exiting)return;exiting=true;jobs.stop();site?.loops8.stop();site?.desk7.stop();objectives.stop();retries.stop();local.stopAll();setTimeout(()=>process.exit(0),4500);clearTimeout(timer);running=true}
const lines=createInterface({input:process.stdin});
lines.on('line',line=>{
 const msg=JSON.parse(line);
 if(msg.n&&waiting.has(msg.n))waiting.get(msg.n)(msg);
 else if(msg.n)return;
 else if(msg.beat)jobs.observe(msg.beat.status===200?msg.beat.data:{error:msg.beat.status===409?msg.beat.data?.error:'unreachable'},{goal:msg.beat.goal,fence:msg.beat.fence});
 else if(msg.confirmReply)asks.get(msg.confirmReply.id)?.(msg.confirmReply.ok===true);
 else if(msg.objectiveStop){jobs.stop();site?.loops8.stop();site?.desk7.stop();retries.stop();objectives.stop()}
 else if(msg.loopPreview||msg.loopStart||msg.deskPreview||msg.deskStart||msg.planPreview===true||msg.reviewPreview!==undefined||msg.reviewStart||msg.objectivePreview!==undefined||msg.objectiveStart){
  if(!objectiveMode)void handleObjective(msg);
 }
 else if(objectiveMode)return;
 else if(msg.verify)void verify(msg.verify,msg.id);
 else if(msg.hqTeam){
  // Only while HQ jobs are paused and no job is held or waiting: a plan already
  // sent names its agents, and its digest would no longer match.
  const next=team(msg.hqTeam);
  if(JSON.stringify(next)!==JSON.stringify({builders:msg.hqTeam.builders,planner:msg.hqTeam.planner}))send({teamOutcome:'Choose two or three different builders and a planner.',team:crew});
  else if(accepting||jobs.phase!=='idle'||objectiveMode||verifying)send({teamOutcome:'Pause HQ jobs and let the current job finish first.',team:crew});
  else{crew=next;write(teamFile,crew);nextProbe=0;send({teamOutcome:'HQ job agents saved.',team:crew})}
 }
 else if(typeof msg.accepting==='boolean'){
  // The one switch a person sets: whether this Mac takes jobs from the HQ worker queue.
  // Nothing in this message can name work, an agent, a grant or a standing allowance.
  accepting=msg.accepting;enrolled=msg.enrolled===true;
  nextProbe=0;clearTimeout(timer);void loop();
 }
});
lines.on('close',shutdown);
for(const signal of ['SIGTERM','SIGINT'])process.on(signal,shutdown);
process.stdout.on('error',shutdown);
