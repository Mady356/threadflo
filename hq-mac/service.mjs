import {SITE_FEATURES,retired,siteCall} from './site.mjs';
import {ledger,components} from './ledger.mjs';
import {worker,team,participants,screened,cloudChoice} from './worker.mjs';
import {stewards} from './steward.mjs';
import {jobSize,smallJobsOn} from './size.mjs';
import {runPart} from './parts.mjs';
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
import {usageBook,names as exhaustedNames} from './exhaustion.mjs';
import {validModel} from './local.mjs';
import {contextLines,noteLines} from './context.mjs';
import {backends,cloudLabel,sentTo,validCloudModel} from './cloud.mjs';
process.umask(0o077);
// The repository every packet must name. agents.mjs already refuses any other checkout.
const repository='https://github.com/Mady356/threadflo.git';
const idle='Ready · HQ jobs paused';
const dir=join(homedir(),'Library/Application Support/Threadflo HQ'),root=join(homedir(),'Threadflo-HQ-sessions');
const send=value=>process.stdout.write(JSON.stringify(value)+'\n');
let stale=false,exiting=false,seq=0,ready={},nextProbe=0,timer,running=false,accepting=false,enrolled=false;
// Network calls go to Swift, which owns the base URL, the device secret and the
// access token. This process names one of five worker routes and a JSON body. It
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
// Verify Local records the model it checked (preflight's cli: "<codex version> · <model>").
// A check of another model does not count for the one chosen now.
const localVerified=(entry,model)=>entry?.status==='Passed'&&typeof entry.cli==='string'&&entry.cli.endsWith(' · '+model);
// Verify Cloud records the service and model the same way ("<codex version> · OpenRouter · <model>").
const cloudVerified=(entry,choice)=>Boolean(choice)&&entry?.status==='Passed'&&typeof entry.cli==='string'&&entry.cli.endsWith(' · '+cloudLabel(choice.backend,choice.model));
const verified=()=>{const r=checks.last();return {...r,local:localVerified(r.local,crew.localModel)?r.local:undefined,
 cloud:cloudVerified(r.cloud,cloudChoice(crew))?r.cloud:undefined}};
const objectives=coordinator({dir,root,repo:process.cwd(),call:sessions.call,local,receipts:verified,
 notify:state=>{send({objectiveState:state});jobs?.progress(state)}});
const retries=recovery({dir,root,repo:process.cwd(),local,receipts:verified,notify:state=>send({objectiveState:state})});
// Which agents build, review and plan HQ jobs on this Mac. A person picks it in the
// menu while HQ jobs are paused. HQ cannot change it: it only sees it in the plan.
const teamFile=join(dir,'hq-team.json');
let crew=(()=>{try{return team(JSON.parse(readFileSync(teamFile,'utf8')))}catch{return team(null)}})();
local.setLocalModel(crew.localModel);
// The cloud model Verify and jobs use: the service chosen for simple tasks, else OpenRouter.
const applyCloud=()=>local.setCloud(cloudChoice(crew)||{backend:'openrouter',model:crew.openrouterModel});
applyCloud();
// The cloud model's API key stays in the macOS keychain. This process asks Swift for
// it right before one agent start and passes it on to that child's environment
// (agents.mjs). It is never stored, logged, written or sent anywhere from here.
let keySeq=0;
const keyAsks=new Map();
local.setKeySource(backend=>new Promise(resolve=>{
 const id=++keySeq;
 const timer=setTimeout(()=>{keyAsks.delete(id);resolve(null)},10000);
 keyAsks.set(id,key=>{clearTimeout(timer);keyAsks.delete(id);resolve(key)});
 send({needKey:{id,backend}});
}));
// Subscriptions out of tokens on this Mac (hq-usage.json): provider and reset time only.
const book=usageBook({file:join(dir,'hq-usage.json')});
// A notification on this Mac (main.swift). One line when a subscription runs out outside an
// HQ job; a job that stops for it says so itself (worker.mjs).
local.watchExhaustion(entry=>{
 const known=Object.hasOwn(book.active(),entry?.provider);
 book.record(entry);
 const taken=jobs?.exhausted(entry)===true,line=book.lines().find(l=>l.startsWith((exhaustedNames[entry?.provider]||'\0')+' '));
 if(!known&&!taken&&line)send({notice:{title:entry.provider==='cloud'?'Free-tier limit reached':'Out of tokens',body:line.slice(0,200)}});
 send({usage:book.lines()});
});
// "Run small jobs without asking". Off unless a person at this Mac switched it on in the menu. Kept in its own file
// here; HQ has no route to it, and which jobs are small is decided by size.mjs alone.
const smallFile=join(dir,'hq-small-jobs.json');
let smallJobs=(()=>{try{return smallJobsOn(readFileSync(smallFile,'utf8'))}catch{return false}})();
// The on-Mac approval. Swift shows the existing V5 dialog with this exact text.
let asked=0,confirmed=false,automatic=false;
const asks=new Map();
function confirm(request,signal){
 return new Promise(resolve=>{
  const id=++asked,{plan,limits}=request;
  asks.set(id,ok=>{asks.delete(id);if(ok)confirmed=true;resolve(ok)});
  signal?.addEventListener('abort',()=>{if(asks.delete(id)){send({confirmCancel:id});resolve(false)}});
  // A steward job only reads and reports. No agent starts. Its dialog says what it reads.
  if(request.steward){
   send({confirm:{id,goal:request.goal,digest:request.planSha256,count:1,planned:false,steward:true,text:[
    'This job only reads and reports. No agent or model starts, and nothing is built or changed.',
    '\nCheck\n'+(stewards[plan.agent]?.name||plan.agent),
    '\nWhat it reads\n'+plan.reads+(plan.source==='github'?'\nThrough the gh command already signed in on this Mac, with read requests only. The app never sees a token.':'\nFrom a throwaway clone of this commit. GitHub is not read.')+
     (plan.compares!==undefined?'\nEarlier runs from HQ to compare with: '+plan.compares:''),
    '\nCommit\n'+plan.base,
    '\nLimits\nNo agent starts · '+limits.minutes+' minutes',
    '\n'+plan.boundary].join('\n')}});
   return;
  }
  // A part job builds the next steps of a plan on main. Its dialog shows every step and every file it may change.
  if(request.part){
   const who=id=>({codex:'Codex',claude:'Claude Code',gemini:'Gemini',cursor:'Cursor'})[id]||id,t=plan.tasks[0];
   // main.swift takes a count of 1 to 4 and shows `loop` in place of its usual limits sentence.
   send({confirm:{id,goal:request.goal,digest:request.planSha256,count:1,planned:false,loop:'Builds '+plan.tasks.length+(plan.tasks.length===1?' step':' steps')+' one after the other: at most '+limits.maxStarts+' agent starts and '+limits.minutes+' minutes in all.',text:[
    'Builds\n'+plan.goal+'\nfrom '+plan.source,
    ...(plan.confirms?['\nThis says is already done\n'+plan.confirms]:[]),
    '\nSteps, one after the other\n\n'+plan.tasks.map(x=>x.instructions).join('\n\n'),
    '\nWho works\nBuilt by '+who(t.builder)+' · the whole part reviewed once by '+who(t.reviewer)+(plan.unavailable?'\nPlanned around: '+plan.unavailable.map(who).join(', ')+' out of tokens':''),
    '\nChecked on this Mac after every step, inside the macOS sandbox\n'+t.checks,
    ...(plan.delivery?['\nWhen it finishes\n'+plan.delivery.text]:[]),
    '\nFiles it may change\n'+request.files.join('\n'),
    '\nLimits\nup to '+limits.maxStarts+' agent starts · '+limits.minutes+' minutes · '+limits.corrections+' corrections per step',
    '\nCommit\n'+plan.base,'\n'+plan.boundary].join('\n')}});
   return;
  }
  // A judge job only reads. Its dialog says so and names the two judges.
  if(request.assess){
   const who=id=>({codex:'Codex',claude:'Claude Code',gemini:'Gemini'})[id]||id;
   send({confirm:{id,goal:request.goal,digest:request.planSha256,count:2,planned:false,assess:true,text:[
    'This job only reads and judges. Nothing is built or changed.',
    '\nMap item\n'+plan.component,
    '\nManifesto\n'+plan.manifestoPath+'\nrevision '+plan.manifestoRevision,
    '\nCommit\n'+plan.base,
    '\nJudges, each on its own\n'+who(plan.judge)+'\n'+who(plan.second)+(plan.unavailable?'\nPlanned around: '+plan.unavailable.map(who).join(', ')+' out of tokens':''),
    '\nLimits\n'+limits.starts+' read-only starts · '+limits.minutes+' minutes each · no corrections',
    '\n'+plan.boundary].join('\n')}});
   return;
  }
  const planned=plan.origin==='planned';
  const agent=id=>id==='local'?'Local model ('+plan.localModel+')':id==='cloud'?'Open model on '+(backends[plan.openModel?.backend]?.name||'a cloud service')+' ('+(plan.openModel?.model||'model not named')+')'
   :({codex:'Codex',claude:'Claude Code',gemini:'Gemini',cursor:'Cursor'})[id]||id;
  send({confirm:{id,goal:request.goal,digest:request.planSha256,count:request.count,planned,...(plan.openModel?{sentTo:sentTo(plan.openModel)}:{}),
   ...(plan.loop?{loop:'This job repeats until it passes: at most '+plan.loop.rounds+' rounds, '+plan.loop.hours+(plan.loop.hours==='1'?' hour':' hours')+' and '+limits.maxStarts+' agent starts in all. '+(plan.loop.until.length?'It also runs this repository\'s own tests on the drafts, sealed off from the network and your files.':'No repository test is run.')}:{}),text:[
   // What happens to a finished result, said first: it is the only way code from this job leaves this Mac for GitHub.
   ...(plan.delivery?['When it finishes\n'+plan.delivery.text+'\n']:[]),
   'Big or small, decided by this Mac\n'+(size=>(size.size==='big'?'Big: '+size.reason+'. This one click covers the whole job.':'Small: '+size.reason+'. "Run small jobs without asking" is off on this Mac.'))(jobSize(plan))+'\n',
   // A loop runs more than once on this one approval: said before the plan itself, with its limits.
   ...(plan.loop?['This job repeats until it passes\n'+plan.loop.text+'\nThis confirmation covers every round. A pause or cancel in HQ, or Stop in this menu, ends it.\n']:[]),
   ...(planned?['Planned on this Mac by '+plan.planner+' (one read-only start) from the prose goal below. Check that the objective does what the goal asks.',
    '\nProse goal from HQ\n\n'+plan.prose,'',
    // What the planner read besides the goal. The agents that build get none of it.
    ...(plan.picture?['What the planner understood from the founder\'s picture\n'+plan.picture.saw,'']:[]),
    ...(plan.context?['What HQ told the planner, as background\n\n'+contextLines(plan.context).join('\n\n'),'']:[]),
    ...(plan.notes?['What every agent is told besides, as background\n\n'+noteLines(plan).join('\n\n'),'']:[])]:[]),
   request.preview,
   // Where code goes when a cloud service builds a task, said before anything else about agents.
   ...(plan.openModel?['\n'+sentTo(plan.openModel)]:[]),
   '\nWho works on each task\n'+plan.tasks.map((t,k)=>'Task '+(k+1)+' · '+(t.difficulty||'hard')+' · built by '+agent(t.builder)+(t.backup?', then '+agent(t.backup)+' if that model cannot finish it':'')+' · reviewed by '+agent(t.reviewer)).join('\n')+
    (plan.unavailable?'\nPlanned around: '+plan.unavailable.map(id=>id==='cloud'?'the cloud model (free-tier limit reached)':agent(id)+' (out of tokens)').join(', '):''),
   '\nFiles\n'+request.files.join('\n'),
   '\nLimits\n'+limits.sessions+' sessions · '+limits.tasks+' tasks · '+limits.starts+' starts, up to '+limits.maxStarts+(plan.loop?' over all '+plan.loop.rounds+' rounds':'')+' with '+limits.corrections+' corrections per task'+(plan.loop?' in each round · '+limits.minutes+' minutes a round, '+plan.loop.hours+(plan.loop.hours==='1'?' hour':' hours')+' in all':' · '+limits.minutes+' minutes')+(limits.planningStarts?' · '+limits.planningStarts+' planning start already used':'')+
    (limits.localCorrections?' · local-model tasks: '+limits.localCorrections+' correction, '+limits.localMinutes+' minutes per start':'')+
    (limits.cloudCorrections?' · cloud-model tasks: '+limits.cloudCorrections+' correction, '+limits.cloudMinutes+' minutes per start':'')+
    (limits.backupCorrections?' · when another agent takes over: '+limits.backupCorrections+' correction':''),
   '\n'+plan.boundary,'\nExact objective approved in HQ\n\n'+plan.objective,'\nExact session requests\n\n'+request.requests.join('\n\n')].join('\n')}});
 });
}
// A picture left by a planning start that this app did not see end.
local.clearPlanning();
const locks=['objective-pending.json','pending.json','verification-pending.json','review-pending.json'];
jobs=worker({dir,root,repository,call:rpc,confirm,objectives,local,receipts:verified,agents:()=>ready,team:()=>crew,usage:()=>book.active(),
 planner:({provider,prompt,base,picture},{signal})=>local.planObjective(provider,prompt,base,signal,picture),
  pulls:signal=>local.openPulls(signal),
 judge:({provider,spec},{signal})=>local.judgeItem(provider,spec,signal,screened),
 steward:{ready:agent=>local.stewardReady(agent),run:({agent,spec,ranAt},{signal})=>local.runSteward(agent,spec,signal,ranAt)},
 delivery:{ready:base=>local.pullRequestReady(base),open:(request,signal)=>local.openPullRequest(request,signal),ship:(request,signal)=>local.shipPullRequest(request,signal)},
 parts:{source:(base,path)=>local.sourceAt(base,path),ready:(base,names)=>local.partReady(base,names),
  run:({plan,...rest},signal)=>runPart({...rest,plan,repo:local.sourceRepo,start:request=>local.partStart({...request,base:plan.base},signal),check:request=>local.partCheck({...request,base:plan.base,signal})})},
 suites:{ready:(base,names)=>local.loopTestsReady(base,names),run:request=>local.runLoopTests(request)},
 small:()=>smallJobs,started:()=>{confirmed=automatic=true;send({autoStarted:true})},
 pending:()=>locks.some(f=>existsSync(join(dir,f))),allow:list=>sessions.expect(list),notify:jobState=>send({jobState}),
 alert:notice=>send({notice})});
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
  // A passing check shows the subscription answers again.
  if(outcome==='Passed')book.clear(provider);
 }catch{outcome=checks.pending()?'Check interrupted. It will be settled without another run.':'Check failed. Confirm sign-in, disk space and branch.'}
 finally{
  verifying=false;send({outcome,checks:checks.last()});nextProbe=0;void loop();
 }
}
// The only source of work from HQ is the worker queue: one claimed job at a time,
// planned here, approved by a founder in HQ and confirmed again on this Mac (by a person,
// or by the Mac itself for a small job where a person switched that on).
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
   if(Date.now()>=nextProbe){ready=local.probe(participants(crew));stale=local.outdated();nextProbe=Date.now()+300000}
   confirmed=automatic=false;
   state=await jobs.tick();
   if(state==='Waiting for HQ jobs'&&stale)state+=' · app update ready, run install.sh';
   // A person confirmed a job in this tick: release the menu, as an objective does when it ends.
   if(confirmed)send({objectiveEnd:state,quiet:automatic});
   // The claim is a long poll, so an idle Mac asks again at once. A parked plan or an unready Mac waits.
   delay=jobs.phase==='waiting'||state.startsWith('HQ jobs paused')?15000:1000;
  }
 }catch(e){
  state=[401,403].includes(e.status)?'Enrol this Mac in HQ':'HQ unreachable · retrying';
  delay=20000;
 }finally{
  send({state,ready,base,checks:checks.last(),team:crew,smallJobs,usage:book.lines()});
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
 // The key for one start, straight to the waiting spawn. Not kept here.
 else if(msg.keyReply)keyAsks.get(msg.keyReply.id)?.(typeof msg.keyReply.key==='string'?msg.keyReply.key:null);
 // Which services have a key in the keychain: true or false only.
 else if(msg.cloudKeys){local.setCloudKeys(msg.cloudKeys);nextProbe=0}
 else if(msg.objectiveStop){jobs.stop();site?.loops8.stop();site?.desk7.stop();retries.stop();objectives.stop()}
 else if(msg.loopPreview||msg.loopStart||msg.deskPreview||msg.deskStart||msg.planPreview===true||msg.reviewPreview!==undefined||msg.reviewStart||msg.objectivePreview!==undefined||msg.objectiveStart){
  if(!objectiveMode)void handleObjective(msg);
 }
 // From the menu only, at any time: it is read once, right before a job would start.
 else if(typeof msg.smallJobs==='boolean'){
  try{write(smallFile,{smallJobs:msg.smallJobs});smallJobs=msg.smallJobs}catch{smallJobs=false}
  send({smallJobs});
 }
 else if(objectiveMode)return;
 else if(msg.verify)void verify(msg.verify,msg.id);
 else if(msg.hqTeam){
  // Only while HQ jobs are paused and no job is held or waiting: a plan already
  // sent names its agents, and its digest would no longer match.
  const next=team(msg.hqTeam),asked=msg.hqTeam||{},choice=cloudChoice(next);
  if(JSON.stringify(next)!==JSON.stringify({builders:asked.builders,planner:asked.planner,openModel:asked.openModel,localModel:asked.localModel,openrouterModel:asked.openrouterModel}))
   send({teamOutcome:!validModel(asked.localModel)?'Use a plain model tag such as qwen2.5-coder:32b.'
    :!validCloudModel('openrouter',asked.openrouterModel)?'Use an OpenRouter model id such as '+backends.openrouter.defaultModel+'.'
    // A service Codex cannot talk to is never switched on (cloud.mjs says why).
    :backends[asked.openModel]?.why||(next.openModel!==asked.openModel?'Choose Off, Local or a cloud service for simple tasks.':'Choose two or three different builders and a planner.'),team:crew});
  else if(accepting||jobs.phase!=='idle'||objectiveMode||verifying)send({teamOutcome:'Pause HQ jobs and let the current job finish first.',team:crew});
  // An open model takes simple tasks only after its Verify passed for that exact model (and service).
  else if(next.openModel==='local'&&!localVerified(checks.last().local,next.localModel))
   send({teamOutcome:'Verify Local on Mac with '+next.localModel+' first.',team:crew});
  else if(choice&&!cloudVerified(checks.last().cloud,choice))
   send({teamOutcome:'Verify Cloud on Mac with '+cloudLabel(choice.backend,choice.model)+' first.',team:crew});
  else{crew=next;write(teamFile,crew);local.setLocalModel(crew.localModel);applyCloud();nextProbe=0;send({teamOutcome:'HQ job agents saved.',team:crew})}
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
