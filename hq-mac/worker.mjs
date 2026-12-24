// The shared HQ worker queue (docs/architecture/hq-shared-worker.md).
// A job runs only after BOTH a founder approved the exact plan digest in HQ AND this Mac
// confirmed that same digest: a person here, or for a small job (size.mjs) this Mac by itself,
// where a person switched that on in its menu. Text from HQ is never executed.
// It can reach an agent only as the objective text of a plan that passed the
// app's own compile() rules, through the existing fixed V5 wrapper, after both
// approvals. No patch text is sent to HQ. A finished result may open one draft pull
// request from this Mac (deliver.mjs), when the approved plan or a founder says so. This Mac then
// checks it, and merges it only after a founder pressed Merge for that exact commit (ship.mjs).
import {readFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {planDigest,sha256} from './digest.mjs';
import {compile} from './objective.mjs';
import {Stop,write} from './handoff.mjs';
import {privateText,bundle,valid} from './sync.mjs';
import {plannerProviders,pictureProviders,plannableComponents,planPrompt,planAgain,extract,planLimits} from './planning.mjs';
import {defaultModel,validModel,localLimits,startsFor,backupCorrections} from './local.mjs';
import {backends,usableBackends,validCloudModel,cloudSafe} from './cloud.mjs';
import {exhaustedEvent} from './exhaustion.mjs';
import {isAssess,assessPlan,combine,assessReceipt} from './judge.mjs';
import {followReasons} from './follow.mjs';
import {isSteward,stewardPlan,stewardReceipt,stewards} from './steward.mjs';
import {usageSummary} from './usage.mjs';
import {cannotSend,deliveryPlan,opensPullRequest,quiet,plannedReady,pullRequestText} from './deliver.mjs';
import {jobSize} from './size.mjs';
import {examFiles,loopPlan,readLoop} from './rounds.mjs';
import {agentNotes,notePulls,pictureFile,readContext,readDetails,readNotes,readPicture,readSaw} from './context.mjs';
import {suiteReasons} from './suites.mjs';
import {isPart,mayChange,partPlan,partReasons,partReceipt,partText,partUnsafe} from './parts.mjs';
import {hqAddress} from './deliver.mjs';
import {isDocument} from './review.mjs';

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
// Notifications on this Mac (main.swift shows them). A person at this Mac is told
// when a plan a founder approved waits for them here, when a job this Mac ran has
// finished, and when it stopped. Short and plain: the job's title at most, never
// a prompt, a path or a key. What a person did here themselves is not announced.
const ownActions=['mac_declined','stopped_on_mac'];
const outOfTokens=['provider_exhausted','subscriptions_exhausted'];
// The job's title, as HQ shows it (workerJobTitle in lib/living-map/hq-worker.ts):
// the first line of the prompt after any V5 header, without a Goal: prefix.
export function jobTitle(j){
 const text=j?.packet?.spec?.objective;
 if(typeof text!=='string')return '';
 const line=text.split(/\r?\n/).map(x=>x.trim()).find(x=>x&&!/^hq\s*v5:\s*objective$/i.test(x))||'';
 return screened(line.replace(/^goal:\s*/i,''),120);
}
export function notice({kind,goal,title='',reason=''}){
 const name=screened(title,120)||'An HQ job';
 const text=kind==='confirm'?['Confirm the plan on this Mac',name+' · approved in HQ. Nothing runs until you confirm it here.']
  :kind==='auto'?['Small job started',name+' · started without a click. Stop it from the HQ menu.']
  :kind==='result'?['Result recorded',name+' · patches kept on this Mac']
  :kind==='opened'?['Draft pull request ready',name+' · review it on GitHub']
  :kind==='merged'?['Merged into main',name+' · HQ is being rebuilt']
  :kind==='kept'?['Pull request not opened',name+' · patches kept on this Mac']
  :kind==='verdict'?['Verdict recorded',name+' · nothing was changed']
  :kind==='report'?['Report recorded',name+' · nothing was changed']
  :kind==='failed'&&outOfTokens.includes(reason)?['Out of tokens · HQ job stopped',name+' · queue it again after the reset']
  :kind==='failed'&&/^[a-z][a-z0-9_]{0,63}$/.test(reason)&&!ownActions.includes(reason)?['HQ job stopped',name+' · '+reason.replaceAll('_',' ')]
  :null;
 return text?{title:text[0],body:text[1],...(valid(goal)?{goal}:{})}:null;
}
export class Refuse extends Error{
 constructor(reason,detail=''){super(reason);this.reason=reason;this.detail=detail}
}
const label=c=>c.mode==='cases'?c.fn+' · '+c.rows.length+' cases':c.mode;

// Which agents build and review HQ jobs on this Mac, and which one plans a prose
// goal. Chosen by a person in the menu, never by HQ. Task k of a plan is built by
// builders[k] and reviewed by the next one in the list, so the reviewer always
// differs from the builder. The default matches compile(): Claude Code, then Codex.
// openModel: an open model builds the tasks whose difficulty is simple, and a
// subscription agent from builders reviews each of them. 'off' (the default),
// 'local' (Ollama on this Mac, localModel) or a cloud service Codex can talk to
// ('openrouter', openrouterModel). It cannot be switched on before its Verify passes.
// With Cursor in the list, Cursor builds every task that is not an open model's and the
// others take turns reviewing, so most of the work uses Cursor's allowance.
export const jobBuilders=['claude','codex','gemini','cursor'];
export const openModels=['off','local',...usableBackends];
export const defaultTeam={builders:['claude','codex'],planner:'codex',openModel:'off',localModel:defaultModel,openrouterModel:backends.openrouter.defaultModel};
export function team(value){
 const b=value?.builders,p=value?.planner;
 const ok=Array.isArray(b)&&b.length>=2&&b.length<=3&&new Set(b).size===b.length&&b.every(x=>jobBuilders.includes(x))&&plannerProviders.includes(p);
 // A file saved before the cloud model had localSimple, on or off. On meant the
 // local model. Anything unknown, or a service that cannot be used, is off.
 const open=openModels.includes(value?.openModel)?value.openModel:value?.openModel===undefined&&value?.localSimple===true?'local':'off';
 return {builders:ok?[...b]:[...defaultTeam.builders],planner:ok?p:defaultTeam.planner,openModel:open,
  localModel:validModel(value?.localModel)?value.localModel:defaultModel,
  openrouterModel:validCloudModel('openrouter',value?.openrouterModel)?value.openrouterModel:defaultTeam.openrouterModel};
}
// Which builder name the open model has in a plan: 'local', 'cloud' or none.
export const openBuilder=t=>t.openModel==='local'?'local':usableBackends.includes(t.openModel)?'cloud':null;
// The cloud service and model a plan names, so both approvals show where code goes.
export const cloudChoice=t=>usableBackends.includes(t.openModel)?{backend:t.openModel,model:t[t.openModel+'Model']}:null;
const isDefault=t=>t.builders.join()===defaultTeam.builders.join()&&t.openModel==='off';
// The agents a job can start on this Mac: its builders and reviewers, its planner and the open model.
export const participants=t=>[...new Set([...t.builders,t.planner,...(openBuilder(t)?[openBuilder(t)]:[])])];
// What a plan was made around, as the plan records it: subscriptions out of tokens
// and the cloud free tier at its limit.
const listed=v=>Array.isArray(v)&&v.every(p=>jobBuilders.includes(p)||p==='cloud')?[...new Set(v)].sort():[];
// Who builds and reviews each task. Sets builder and reviewer on every task and
// returns what the plan must say about it.
export function assign(tasks,chosen,unavailable=[]){
 const t=team(chosen),gone=listed(unavailable),open=openBuilder(t);
 // Subscriptions out of tokens on this Mac are left out. The plan names who works,
 // so a founder approves exactly that, and the runner never switches agents.
 const out=gone.filter(p=>t.builders.includes(p));
 const subs=t.builders.filter(p=>!out.includes(p)),reviewers=subs.filter(p=>p!=='cursor');
 // The cloud free tier at its limit: simple tasks go to the subscriptions instead,
 // which is always allowed. Never the other way round.
 const cloudOut=open==='cloud'&&gone.includes('cloud');
 const used={local:false,cloud:false};
 let diverted=false;
 tasks.forEach((x,k)=>{
  // Defence in depth: nothing about money, stock, sign-in, schema or settings goes
  // to a cloud service, even if a task were somehow marked simple.
  if(open==='cloud'&&x.difficulty==='simple'&&!cloudSafe(x.difficulty,x.files))x.difficulty='hard';
  if(open&&x.difficulty==='simple'){
   if(cloudOut)diverted=true;
   else{
    // Built by the open model, always reviewed by a subscription agent.
    if(!subs.length)throw new Refuse('subscriptions_exhausted');
    x.builder=open;x.reviewer=(reviewers.length?reviewers:subs)[k%(reviewers.length||subs.length)];used[open]=true;
    // Who takes over when the open model cannot finish: another subscription agent, never this task's reviewer. With one
    // subscription left there is none, and the plan names none.
    const backup=subs.includes('cursor')&&x.reviewer!=='cursor'?'cursor':subs.length>1?subs[(subs.indexOf(x.reviewer)+1)%subs.length]:null;
    if(backup)x.backup=backup;
    return;
   }
  }
  // A hard task needs two different subscription agents. An open model never stands in.
  if(subs.length<2)throw new Refuse('subscriptions_exhausted');
  if(subs.includes('cursor')){x.builder='cursor';x.reviewer=reviewers[k%reviewers.length];return}
  x.builder=subs[k%subs.length];x.reviewer=subs[(k+1)%subs.length];
 });
 return {team:t,used,unavailable:[...out,...(diverted?['cloud']:[])].sort()};
}

// Packet to plan. A packet is {goal, spec, knowledge}. spec comes from intake()
// in scripts/engineering-control-plane/phase4/contracts.mjs: objective, priority,
// baseline, repository, ref, policy, budget and digests. It names no files and no
// checks, and this app can only run exact files with fixed checks. So a packet
// maps to a plan here only when its objective IS a V5 objective, as a founder
// would paste it from the clipboard. A prose objective first goes through the
// planning step (plannedPlan below). Anything else is refused with a reason code.
// Nothing is guessed here: no files, checks or components are invented.
// delivery: whether this Mac can open a pull request ('' or the reason it cannot). The plan
// then says what happens to a finished result. Undefined, as in a plan made before this
// existed, leaves the plan without that field.
export function packetPlan(packet,{base,repository,team:chosen=defaultTeam,unavailable=[],delivery}){
 const spec=identity(packet,{base,repository});
 const text=spec.objective;
 if(typeof text!=='string'||!text.startsWith(header))throw new Refuse('packet_unsupported');
 let c;
 try{c=compile(text,base)}catch(e){throw new Refuse('objective_rejected',e instanceof Stop?e.message:'')}
 // The handoff pins the Living Map components the session covers. Stay inside them.
 const pinned=packet.knowledge?.pinned?.components;
 if(!Array.isArray(pinned)||!c.groups.every(g=>pinned.includes(g.component)))throw new Refuse('component_out_of_scope');
 const tasks=c.groups.flatMap(g=>g.tasks.map(x=>({component:g.component,order:g.independent?'independent':'ordered',
  files:x.files,checks:label(x.checks),difficulty:x.difficulty,builder:x.builder,reviewer:x.reviewer,instructions:x.task.split('\n').slice(1).join('\n')})));
 const {team:t,used,unavailable:out}=assign(tasks,chosen,unavailable);
 const {local,cloud}=used,small={corrections:String(localLimits.corrections),minutes:String(localLimits.minutes)};
 // A loop the founder asked for when queueing. It changes how often this plan may run, never what it may do.
 const asked=packet.loop===undefined?null:readLoop(packet.loop);
 if(packet.loop!==undefined&&!asked)throw new Refuse('loop_invalid');
 if(asked){const own=examFiles(tasks.flatMap(x=>x.files));if(own.length)throw new Refuse('loop_scope','A loop cannot change tests or their settings: '+own.slice(0,3).join(', '))}
 // The worst case: every round starts over. A later round usually needs fewer.
 const maxStarts=tasks.reduce((n,x)=>n+startsFor(x,2),0)*(asked?+asked.rounds:1);
 const ends=delivery===undefined?null:deliveryPlan({goal:packet.goal,files:tasks.flatMap(t=>t.files),ready:delivery});
 // Strings only: the digest is over JSON text, and numbers invite drift.
 return {format,base:c.base,key:c.key,goal:c.goal,objective:text,tasks,
  limits:{sessions:String(c.groups.length),tasks:String(c.count),starts:String(c.count*2),maxStarts:String(maxStarts),corrections:'2',minutes:'45',
   ...(local?{localCorrections:small.corrections,localMinutes:small.minutes}:{}),
   ...(cloud?{cloudCorrections:small.corrections,cloudMinutes:small.minutes}:{}),
   ...(tasks.some(x=>x.backup)?{backupCorrections:String(backupCorrections)}:{})},
  boundary:ends?.mode==='draft_pull_request'?'Agents work in isolated clones under ~/Threadflo-HQ-sessions with no remote and cannot push. Only a finished result that passes its checks leaves this Mac, as one draft pull request. No merge or deployment.'+(tasks.some(x=>isDocument(x.files,{mode:x.checks}))?' A document is also sent when its reviewer still has points after the last correction: the pull request lists them.':'')
   :'Isolated clones under ~/Threadflo-HQ-sessions with no remote. No push, merge or deployment. Patches stay on this Mac.',
  ...(local?{localModel:t.localModel}:{}),...(cloud?{openModel:cloudChoice(t)}:{}),...(out.length?{unavailable:out}:{}),...(ends?{delivery:ends}:{}),...(asked?{loop:loopPlan(asked,maxStarts)}:{})};
}
// What the planner was told besides the goal, in the plan word for word, so the digest a founder approves covers
// it. saw: the planner's sentence about the picture. Both are absent when HQ sent neither.
function told(packet,saw){
 const context=packet.context===undefined||packet.context===null?null:readContext(packet.context),file=packet.picture===undefined?null:pictureFile(packet.picture);
 if(packet.context&&!context)throw new Refuse('context_invalid');
 if(packet.picture!==undefined&&!(file&&typeof saw==='string'&&readSaw(saw)===saw))throw new Refuse('picture_unread');
 return {...(context?{context}:{}),...(file?{picture:{file,saw}}:{})};
}
// Prose is what a founder types in HQ. Text in any HQ format other than a V5
// objective is not prose and is refused as before, without a planner.
export const isProse=spec=>typeof spec?.objective==='string'&&!/^\s*HQ\s*V\d/i.test(spec.objective);
function identity(packet,{base,repository}){
 const spec=packet?.spec;
 if(!spec||typeof spec!=='object'||Array.isArray(spec))throw new Refuse('packet_invalid');
 if(spec.repository!==repository)throw new Refuse('repository_mismatch');
 if(typeof spec.baseline!=='string'||spec.baseline!==base)throw new Refuse('baseline_mismatch');
 return spec;
}
// A plan made on this Mac from a prose goal. The V5 text the planner proposed goes
// through packetPlan() exactly as a founder's own objective would. The plan says
// where it came from: origin, the founder's prose, the planner and its planning starts (one, or two when the first plan broke a rule).
// notes: what this Mac adds to HQ's background, made once while planning and kept with the plan (context.mjs).
export function plannedPlan(packet,env,{text,provider,saw,starts=1,notes}){
 const spec=identity(packet,env);
 if(!isProse(spec))throw new Refuse('packet_invalid');
 if(!plannerProviders.includes(provider))throw new Refuse('planner_unavailable');
 let p;
 try{p=packetPlan({...packet,spec:{...spec,objective:text}},env)}
 catch(e){
  if(e instanceof Refuse&&['packet_unsupported','objective_rejected','component_out_of_scope'].includes(e.reason))throw new Refuse('plan_rejected',e.reason+(e.detail?' · '+e.detail:''));
  throw e;
 }
 const {format:f,base,key,goal,objective,tasks,limits,boundary,...rest}=p;
 return {format:f,origin:'planned',prose:spec.objective,planner:provider,base,key,goal,objective,tasks,
  limits:{...limits,planningStarts:String(starts)},boundary,...rest,...told(packet,saw),...(notes?{notes}:{})};
}
// The planning start as the journal keeps it: who, how long, and the tokens its CLI reported.
const planningOf=p=>p?{provider:p.provider,seconds:Number.isFinite(p.seconds)&&p.seconds>=0?p.seconds:0,...(p.usage&&typeof p.usage==='object'?{usage:p.usage}:{})}:null;
// One safe line of a pull request: no links, mentions, addresses, long digests or anything private.
export const pullLine=(text,limit)=>{
 // Screened before anything long is taken out, so half a key is never left behind.
 const plain=String(text).replace(/[^\s@<>"'(),;:]+@[^\s@<>"'(),;:]+\.[A-Za-z]{2,}/g,'').replace(/\+?\d(?:[ ().-]?\d){9,}/g,'');
 if(unsafe(plain))return '';
 const line=quiet(plain.replace(/\b[0-9a-f]{20,}\b/gi,'')).replace(/[\x00-\x1f\x7f-\x9f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g,''),cut=line.length>limit?line.slice(0,limit-1).trimEnd()+'…':line;
 return unsafe(cut)?'':cut;
};
const plannedEntry=p=>p&&valid(p.goal)&&/^[a-f0-9]{40}$/.test(p.baseline)&&digest.test(p.planSha256)&&typeof p.text==='string'&&
 p.text.length<=planLimits.chars&&(p.starts===undefined||p.starts===2)&&(p.notes===undefined||p.notes!==null&&typeof p.notes==='object')&&plannerProviders.includes(p.provider)&&(p.saw===undefined||typeof p.saw==='string');

// The candidate HQ records: digests, ids, paths, verdicts and a test summary.
// Read from the verified local records only. No patch text.
// What the job used, from the saved run: per task and role, bounded (usage.mjs).
// plan: the approved plan, for the open model's name. planning: the one planning start.
// ids: every round of a loop, each its own saved run.
export function jobUsage({root,id,ids=[id],plan,planning=null}){
 try{
  const all=ids.map(one=>{
   const saved=JSON.parse(readFileSync(join(root,'objective-'+one,'objective.json'),'utf8'));
   if(saved.id!==one)throw new Stop('Unexpected record.');
   return saved;
  });
  const summary=usageSummary({groups:all.flatMap(s=>s.plan?.groups||[]),runs:all.flatMap(s=>s.runs||[]),planning,
   models:{...(typeof plan?.localModel==='string'?{local:plan.localModel}:{}),...(typeof plan?.openModel?.model==='string'?{cloud:plan.openModel.model}:{})}});
  // An event holds 4,096 bytes and a receipt 16,000. Rows are dropped before either is at risk.
  if(summary&&JSON.stringify(summary).length>3000)summary.rows=[];
  return summary&&!unsafe(JSON.stringify(summary))?summary:null;
 }catch{return null}
}
export function receipt({root,id,spec,planSha256,starts=0,evidence=bundle,usage=null}){
 const rows=evidence(root,{id,type:'objective'},false);
 const saved=JSON.parse(readFileSync(join(root,'objective-'+id,'objective.json'),'utf8'));
 if(saved.id!==id||saved.status!=='Founder review'||!rows.length||rows.some(r=>r.state!=='review')||saved.loop&&saved.loop.passed!==true)throw new Stop('Incomplete evidence.');
 const patches=[],parts=[];
 for(const row of rows)for(const r of row.rounds){
  if(Object.hasOwn(r,'patch')||!valid(row.session)||!digest.test(r.sha256))throw new Stop('Unexpected evidence.');
  const place=[row.session,'task-'+r.task,'round-'+r.round,'draft.patch'];
  const bytes=readFileSync(join(root,...place));
  if(sha256(bytes)!==r.sha256)throw new Stop('Patch changed.');
  parts.push(bytes);
  patches.push({session:row.session,component:row.component,task:r.task,round:r.round,files:r.files,sha256:r.sha256,
   builder:r.builder,reviewer:r.reviewer,verdict:r.verdict,tests:r.tests,...(r.open?{open:r.open}:{}),path:'~/Threadflo-HQ-sessions/'+place.join('/')});
 }
 const cases=rows.reduce((n,r)=>n+r.cases,0),staticOnly=rows.reduce((n,r)=>n+r.staticOnly,0);
 const left=patches.reduce((n,p)=>n+(p.open||0),0);
 // One digest for the whole patch set: SHA-256 of the saved draft.patch files, concatenated in the order listed.
 const artifactSha256=sha256(Buffer.concat(parts));
 const tree=saved.combined?.tree||'';
 const verificationKey=sha256(JSON.stringify({source:spec.baseline,repository:spec.repository,artifact:artifactSha256,
  inputs:{planSha256,tree,patches:patches.map(p=>p.sha256),cases,staticOnly}}));
 // The repository tests a loop ran on exactly this combined result.
 const ran=Array.isArray(saved.loop?.results)?saved.loop.results:[];
 const body={format:'threadflo-hq-mac/receipt/1',objective:id,base:saved.plan.base,planSha256,tree,
  artifact:'SHA-256 of the saved draft.patch files, concatenated in the order listed',
  sessions:rows.map(r=>({id:r.session,component:r.component,state:r.state})),patches,
  tests:{cases,staticOnly,summary:(left?'The reviewer still has '+left+(left===1?' point':' points')+' open, listed in the pull request. Read them before merging. ':'')+cases+' example checks passed · '+staticOnly+' static only.'+(ran.length?' Repository tests passed: '+ran.join(', ')+'.':'')+' Application integration untested.',...(ran.length?{suites:ran}:{})},
  ...(saved.loop?{loop:{round:String(saved.loop.round),of:String(saved.loop.of),until:saved.loop.until}}:{}),
  starts,...(usage?{usage}:{}),kept:'Patch files are kept on this Mac under ~/Threadflo-HQ-sessions/. No patch text is sent to HQ.'};
 if(unsafe(JSON.stringify(body))){
  // A file name tripped a screen. Keep the digests, withhold the names.
  for(const p of body.patches){p.files=p.files.map(f=>'withheld '+sha256(f).slice(0,12));p.path='withheld'}
  if(unsafe(JSON.stringify(body)))throw new Stop('Receipt withheld.');
 }
 // Behaviour checks ran on every patch, or a person must look.
 return {artifactSha256,verificationKey,verdict:cases>0&&staticOnly===0?'ready':'human_review',receipt:body};
}

// The points a receipt says are open, read from the saved review of exactly that patch.
export function openPoints(root,patches){
 return patches.filter(p=>p.open).flatMap(p=>{
  const v=JSON.parse(readFileSync(join(root,p.session,'task-'+p.task,'round-'+p.round,'review.json'),'utf8'));
  if(v.sha256!==p.sha256||v.findings?.length!==p.open)throw new Stop('Review changed.');
  return v.findings;
 });
}

/** @type {(request:{provider:string,prompt:string,base:string},context:{signal:AbortSignal,heartbeat:()=>Promise<void>})=>Promise<{text?:string,error?:string}|null>} */
const noPlanner=async()=>({error:'No planner on this Mac'});
/** One judge of a judge job. @type {(request:{provider:string,spec:any},context:{signal:AbortSignal,heartbeat:()=>Promise<void>})=>Promise<{answer?:object,criteria?:object[],error?:string,reason?:string}|null>} */
const noJudge=async()=>({error:'No judge on this Mac'});
/** A steward check (steward.mjs). ready(agent): '' or a reason code. run: {report} or {error, reason}. @type {{ready:(agent:string)=>string,run:(request:{agent:string,spec:any,ranAt:string},context:{signal:AbortSignal,heartbeat:()=>Promise<void>})=>Promise<{report?:object,error?:string,reason?:string}|null>}} */
const noSteward={ready:()=>'steward_unavailable',run:async()=>null};
/** Draft pull requests (deliver.mjs). ready(base): '' or a reason. open: {state:'opened',…} or {state:'kept',reason}. ship: a step of the open pull request (ship.mjs), or absent. Null: this Mac has no delivery, and a plan does not mention it. @type {null|{ready:(base:string)=>string,open:(request:any,signal:AbortSignal)=>Promise<any>,ship?:(request:any,signal:AbortSignal)=>Promise<any>}} */
const noDelivery=null;
/** Part jobs (parts.mjs). source(base,path): the plan file at that commit, or null. ready(base,names): '' or a reason. run: {id,done,of,why}. Null: this Mac does not take them, and HQ keeps them for one that does. @type {null|{source:(base:string,path:string)=>string|null,ready:(base:string,names:string[])=>string,run:(request:any,signal:AbortSignal)=>Promise<any>}} */
const noParts=null;
// Every task the cloud model builds has a backup in the approved plan.
const covered=plan=>Array.isArray(plan?.tasks)&&plan.tasks.every(t=>t.builder!=='cloud'||t.backup);
/** Repository tests of a loop (suites.mjs). ready(base,names): '' or a reason. run: {ok,results,suite?,detail?}. @type {{ready:(base:string,names:string[])=>string,run:(request:any)=>Promise<any>}} */
const noSuites={ready:(base,names)=>names.length?'sandbox_unavailable':'',run:async()=>{throw new Stop('No repository tests on this Mac.')}};
// What HQ answers when it cannot hand over a picture.
const pictureReasons=['picture_scope','picture_unavailable','picture_unsupported','picture_too_big'];
const loopReasons=['loop_rounds_used','loop_time_used','loop_no_progress','loop_needs_founder','loop_round_stopped'];
// Why a task stopped (cycle.mjs), in the words HQ explains.
const runCauses=['review_unresolved','review_repeated','review_decision','builder_disputed'];
const live=['held','running','delivering'];
const stewardReasons=['gh_missing','gh_not_signed_in','github_read_failed','report_rejected','packet_invalid','steward_busy','steward_failed'];
export function worker({dir,root,repository,call,confirm,objectives,local,receipts,agents=()=>({claude:'ready',codex:'ready'}),
 team:chosen=()=>defaultTeam,planner=noPlanner,pulls=null,judge=noJudge,steward=noSteward,delivery=noDelivery,parts=noParts,suites=noSuites,usage=()=>({}),
 small=()=>false,started=()=>{},pending=()=>false,allow=()=>{},notify=()=>{},alert=()=>{},evidence=bundle,now=Date.now,
 confirmMs=30*60000,parkedMs=60000,beatMs=20000,graceMs=75000,progressMs=15000,
 pause=ms=>new Promise(r=>setTimeout(r,ms))}){
 const file=join(dir,'worker-job.json');
 // The only state kept between ticks: which claim this Mac holds or waits on.
 let job=null,active=false,halt=null,lastBeat=0,lastOk=0,lastProgress=0,progressed=0,planning=null,spent=null,named='',running=null;
 // Plans made here from prose goals, kept until their job ends, so an approved
 // plan is rebuilt from the same V5 text and the planner never runs twice.
 let plans=[];
 try{const {plans:saved,...rest}=JSON.parse(readFileSync(file,'utf8'));job=rest;plans=Array.isArray(saved)?saved.filter(plannedEntry).slice(-8):[]}catch{job=null}
 if(job&&!(valid(job.goal)&&Number.isSafeInteger(job.fence)&&Number.isSafeInteger(job.seq)))job=null;
 function save(next){job=next;if(next||plans.length)write(file,{...(next||{}),plans});else rmSync(file,{force:true})}
 function remember(entry){plans=[...plans.filter(p=>p.goal!==entry.goal),entry].slice(-8);save(job)}
 const current=()=>team(chosen());
 // Subscriptions out of tokens on this Mac and the cloud free tier at its limit, sorted. From hq-usage.json, never from HQ.
 const exhausted=()=>{try{return listed(Object.keys(usage()||{}))}catch{return []}};
 // A Mac that can deliver says so. HQ hands a finished job back only to a Mac that asks for it.
 // It also says that it can show its planner a picture: HQ gives such a job to no older app.
 const ask={repository,...(delivery?{deliver:true}:{}),...(delivery?.ship?{ship:true}:{}),pictures:true,...(parts?{parts:true}:{})};
 const claim=()=>({goal:job.goal,fence:job.fence});
 const seq=()=>{const n=job.seq;save({...job,seq:n+1});return n};
 const report=body=>call('report',{...claim(),...body});
 const say=text=>{notify(text);return text};
 // A notification on this Mac about the job it holds. Never allowed to disturb the job.
 const tell=(kind,reason='')=>{try{const n=notice({kind,goal:job?.goal,title:named,reason});if(n)alert(n)}catch{}};
 function unready(){
  try{if(!/^[a-f0-9]{40}$/.test(local.revision()))return 'check the installed branch'}catch{return 'check the installed branch'}
  const r=receipts(),a=agents(),need=participants(current());
  if(!need.every(p=>r[p]?.status==='Passed'))return 'verify '+need.join(', ')+' first';
  // The local model is switched on but Ollama or its model is not there: say so, and wait.
  if(need.includes('local')&&a.local!=='ready')return 'local model not ready ('+(typeof a.local==='string'?a.local.slice(0,80):'check Ollama')+') · start Ollama or switch the local model off';
  // The same for the cloud model: no key in the keychain yet, or no usable service.
  if(need.includes('cloud')&&a.cloud!=='ready')return 'cloud model not ready ('+(typeof a.cloud==='string'?a.cloud.slice(0,80):'check the key')+') · add the key or switch the open model off';
  if(!need.every(p=>a[p]==='ready'))return 'check the CLI logins';
  // Nothing could plan or review. Leave jobs queued rather than fail them.
  const out=exhausted();
  if(current().builders.filter(p=>p!=='cursor').every(p=>out.includes(p)))return 'every subscription is out of tokens';
  if(!local.hasSpace())return 'low disk space';
  if(pending())return 'finish pending local work first';
  return '';
 }
 // Stop the run through the app's own stop path. Never restarted from here.
 function stopNow(why){if(halt)return;halt=why;objectives.stop();planning?.abort()}
 // A heartbeat answer, from this module or from the Swift background timer.
 function observe(reply,key){
  if(!job||!live.includes(job.phase))return;
  if(key&&(key.goal!==job.goal||key.fence!==job.fence))return;
  if(reply?.error==='stale_claim'){stopNow('stale');return}
  if(reply?.error)return;
  lastOk=now();
  if(reply?.control==='pause'||reply?.control==='cancel')stopNow(reply.control);
 }
 async function beat(force=false){
  if(!job||!live.includes(job.phase)||halt)return;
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
 async function fail(reason,detail='',extra=[]){
  const text=screened(detail),held=job;
  if(held)tell('failed',reason);
  const events=()=>[...extra.map(e=>({seq:seq(),...e})),...(text?[{seq:seq(),kind:'failed',details:{reason,detail:text}}]:[])];
  for(let attempt=0;held&&attempt<2;attempt++){
   try{const list=events();await report({state:'failed',reason,...(list.length?{events:list}:{})});break}
   catch(e){if(e.code||attempt)break;await pause(1500)}
  }
  if(held)plans=plans.filter(p=>p.goal!==held.goal);
  save(null);
  return say('HQ job stopped · '+reason.replaceAll('_',' '));
 }
 async function acknowledge(control){
  const state=control==='cancel'?'cancelled':'paused';
  try{await report({state,events:[{seq:seq(),kind:'stopped',details:{control}}]})}catch{}
  // A paused job keeps its plan and can come back to this Mac. A cancelled one cannot.
  if(control==='cancel')plans=plans.filter(p=>p.goal!==job.goal);
  save(null);
  return say('HQ job '+state+' by a founder');
 }
 function halted(extra=[]){
  const why=halt;halt=null;
  // A stale claim means another fence owns the job. Stop and say nothing more to HQ.
  if(why==='stale'){save(null);return say('HQ job · claim lost · stopped')}
  if(why==='pause'||why==='cancel')return acknowledge(why);
  // A subscription ran out of tokens. The task stops; no other agent takes it over.
  if(why==='exhausted'){const e=spent;spent=null;return fail('provider_exhausted','',[spentEvent(e),...extra])}
  return fail(why==='mac'?'stopped_on_mac':'hq_unreachable','',extra);
 }
 // HQ refused a step. Find out why from a fresh heartbeat and stop accordingly.
 async function refused(e){
  if(e.code==='stale_claim'){halt='stale';return halted()}
  if(e.code==='control_pending'){await beat(true);if(halt)return halted()}
  return fail(['approval_required','mac_approval_required','stale_plan','invalid_transition'].includes(e.code)?e.code:'hq_refused');
 }
 // The one event HQ gets about it: provider and reset time, no CLI text.
 const spentEvent=e=>({kind:'provider_exhausted',details:exhaustedEvent(e)});
 function refusal(e){
  if(e instanceof Refuse)return [e.reason,e.detail];
  if(e instanceof Stop)return ['preflight_failed',e.message];
  return ['planning_failed',''];
 }
 async function derive(packet,planned,unavailable,ready){
  const env={base:local.revision(),repository,team:current(),unavailable,delivery:ready};
  const plan=planned?plannedPlan(packet,env,planned):packetPlan(packet,env);
  // A loop's tests must be able to run here before anybody is asked to approve them.
  if(plan.loop){const why=suites.ready(plan.base,plan.loop.until);if(why)throw new Refuse(suiteReasons.includes(why)?why:'loop_tests_unavailable')}
  allow(plan.tasks.map(t=>t.component));
  // The app's own preflight: scope, pending work, verified agents, earlier receipt.
  // The plan's own builder, reviewer and backup for each task are the ones that run.
  const routing=isDefault(current())&&!plan.unavailable?undefined:plan.tasks.map(({builder,reviewer,backup})=>({builder,reviewer,...(backup?{backup}:{})}));
  return {plan,offer:await objectives.prepare(plan.objective,undefined,routing)};
 }
 // Read-only planning for a prose goal. Nothing it returns runs until it passes compile() and both
 // approvals. A plan that breaks a rule is planned once more, with the rule it broke; never a third time,
 // and never when private text was in it.
 async function planProse(packet){
  const spec=identity(packet,{base:local.revision(),repository});
  const prose=spec.objective;
  if(typeof prose!=='string'||!prose.trim()||prose.length>2000||/[\x00-\x09\x0b-\x1f\x7f]/.test(prose))throw new Refuse('packet_invalid');
  const components=plannableComponents(packet.knowledge?.pinned?.components);
  if(!components.length)throw new Refuse('component_out_of_scope');
  const context=packet.context===undefined||packet.context===null?null:readContext(packet.context);
  if(packet.context&&!context)throw new Refuse('context_invalid');
  const pictured=packet.picture!==undefined;
  if(pictured&&!pictureFile(packet.picture))throw new Refuse('picture_invalid');
  const able=pictured?pictureProviders:plannerProviders;
  let provider=current().planner;
  if(!plannerProviders.includes(provider))throw new Refuse('planner_unavailable');
  // The chosen planner is out of tokens: plan with another verified subscription on this Mac.
  const out=exhausted();
  if(out.includes(provider)||!able.includes(provider)){
   const r=receipts(),a=agents(),chosenOut=out.includes(provider);
   provider=current().builders.find(p=>able.includes(p)&&!out.includes(p)&&r[p]?.status==='Passed'&&a[p]==='ready');
   if(!provider)throw new Refuse(pictured&&!chosenOut?'picture_planner':'subscriptions_exhausted');
  }
  // Fetched last, kept in memory only until it is in the planner's own folder.
  let picture;
  if(pictured){
   try{picture=readPicture(await call('picture',claim()))}
   catch(e){
    // Paused, cancelled or lost while planning: found out the usual way.
    if(['stale_claim','control_pending'].includes(e.code)){await beat(true);if(halt)return null}
    throw new Refuse(pictureReasons.includes(e.code)?e.code:'picture_unavailable');
   }
   if(!picture)throw new Refuse('picture_invalid');
  }
  // Read once, before any agent starts. A plan says when GitHub could not be read; that never stops a job.
  let notes;
  if(pulls){
   say('HQ job · reading the open pull requests');
   planning=new AbortController();
   let rows=null;
   try{rows=await pulls(planning.signal)}catch{}finally{planning=null}
   if(!halt)await beat();
   if(halt)return null;
   const details=context?readDetails(packet.details,context.items.length):null;
   notes=readNotes({...(details?{details}:{}),pulls:notePulls(rows,prose,pullLine),cannotSend},context)||undefined;
   if(notes&&unsafe(JSON.stringify(notes)))notes={pulls:null,cannotSend};
  }
  const prompt=planPrompt({prose,components,base:spec.baseline,loop:packet.loop!==undefined,context,notes:notes?agentNotes({context,notes}):null,picture:pictured});
  const began=now(),used=[];
  let broke=null;
  for(let starts=1;;starts++){
   say('HQ job · planning with '+provider+(broke?' again: the first plan broke a rule':'')+' (read only)');
   planning=new AbortController();
   let reply;
   try{
    reply=await planner({provider,prompt:broke?planAgain(prompt,broke):prompt,base:spec.baseline,...(picture?{picture}:{})},
     {signal:planning.signal,heartbeat:async()=>{await beat();if(halt)throw new Stop('Stopped by HQ.')}});
   }catch{reply=null}
   finally{planning=null}
   // The planner ran out of tokens. Reported once; the job is not planned again.
   if(!halt&&reply?.exhausted?.provider===provider){spent=reply.exhausted;halt='exhausted'}
   if(halt)return null;
   if(!reply||typeof reply.text!=='string')throw new Refuse('planning_failed',typeof reply?.error==='string'?reply.error:'');
   const u=reply.usage;
   used.push([u?.input,u?.output].every(n=>Number.isSafeInteger(n)&&n>=0)?u:null);
   const x=extract(reply.text,{picture:pictured});
   if(unsafe(reply.text+'\n'+(x.saw||'')))throw new Refuse('plan_rejected','private text in the proposed objective');
   try{
    if(x.error)throw new Refuse(x.reason||'plan_rejected',x.error);
    // The same rules the plan is derived under next. Broken here, the planner hears which one.
    plannedPlan(packet,{base:local.revision(),repository,team:current(),unavailable:exhausted()},{text:x.text,provider,saw:x.saw,notes});
   }catch(e){
    if(starts>1||!(e instanceof Refuse)||e.reason!=='plan_rejected')throw e;
    broke=e.detail||'it was not in the format';
    continue;
   }
   const all=used.every(Boolean),sum=key=>used.reduce((n,v)=>n+v[key],0);
   // For the job's usage summary: how long planning took and what its CLI reported, over both starts.
   return {text:x.text,...(x.saw?{saw:x.saw}:{}),provider,...(starts>1?{starts}:{}),...(notes?{notes}:{}),seconds:Math.max(0,Math.round((now()-began)/1000)),
    ...(all?{usage:{input:sum('input'),output:sum('output'),...(used.every(v=>Number.isFinite(v.usd)&&v.usd>=0)?{usd:sum('usd')}:{})}}:{})};
  }
 }
 // The plan of a judge job: fixed by the packet and by the two judges this Mac
 // names. No agent plans it and no objective is compiled.
 function judgePlan(packet,unavailable){
  // Cursor does not judge. Where it builds, the planner chosen here can be the second judge.
  const t=current(),judges=t.builders.includes('cursor')?[...new Set([...t.builders.filter(p=>p!=='cursor'),t.planner])]:t.builders;
  const made=assessPlan(identity(packet,{base:local.revision(),repository}),{builders:judges,unavailable});
  if(made.error)throw new Refuse(made.error);
  return made.plan;
 }
 // HQ moves with every merge to main. Before anything is derived from this checkout it
 // moves to the job's own commit. Null when it is there, or cannot be asked to move:
 // identity() then refuses the job as before.
 async function align(j){
  const want=j.packet?.spec?.baseline;
  if(!local.follow||typeof want!=='string'||!/^[a-f0-9]{40}$/.test(want)||j.packet.spec.repository!==repository)return null;
  try{if(local.revision()===want)return null}catch{return null}
  say('HQ job · updating this Mac to HQ\'s version');
  planning=new AbortController();
  let why;
  try{why=await local.follow(want,planning.signal)}catch{why='update_failed'}
  finally{planning=null}
  if(!halt)await beat(true);
  if(halt)return halted();
  return why?fail(followReasons.includes(why)?why:'update_failed'):null;
 }
 // Asked once, when the plan is made. A Mac that cannot open a pull request still builds: the plan says why.
 function canDeliver(){
  if(!delivery)return undefined;
  try{return delivery.ready(local.revision())}catch{return 'gh_not_signed_in'}
 }
 async function propose(j){
  const moved=await align(j);
  if(moved!==null)return moved;
  let plan,planned=null;
  try{
   if(isAssess(j.packet))plan=judgePlan(j.packet,exhausted());
   else if(isSteward(j.packet))plan=checkPlan(j.packet);
   else if(isPart(j.packet))plan=partOf(j.packet,exhausted(),canDeliver());
   else{
    if(isProse(j.packet?.spec)){
     planned=await planProse(j.packet);
     if(halt)return halted();
    }
    ({plan}=await derive(j.packet,planned,exhausted(),canDeliver()));
   }
  }catch(e){return fail(...refusal(e))}
  const mine=planDigest(j.packet.spec,plan);
  // Kept before HQ sees the plan, so an approval can always be matched to its text.
  if(planned)remember({goal:j.goal,baseline:j.packet.spec.baseline,planSha256:mine,text:planned.text,...(planned.saw?{saw:planned.saw}:{}),...(planned.starts?{starts:planned.starts}:{}),...(planned.notes?{notes:planned.notes}:{}),provider:planned.provider,
   seconds:planned.seconds,...(planned.usage?{usage:planned.usage}:{})});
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
  if(r.approvedPlanSha256!==r.planSha256){
   // This plan can wait without this Mac: once approved, HQ hands it out again and its text is in the journal.
   // Meanwhile anything a founder already approved, or pressed on a finished job, goes first.
   if(!unready()){
    const {job:first}=await call('claim',{...ask,approved:true});
    if(first)return take(first);
   }
   return 'HQ job · waiting for a founder to approve the plan';
  }
  const why=unready();
  if(why)return 'HQ plan approved · '+why;
  const {job:next}=await call('claim',ask);
  if(!next)return 'HQ plan approved · claiming';
  return take(next);
 }
 // The second approval and the move to running, for any kind of job. Null means
 // both approvals are recorded and the job is running; otherwise what happened.
 async function bothApprovals(mine,request){
  // Small, and a person switched this on here: no dialog. Judged on the plan this Mac derived again, read at this
  // moment. Everything else is the same: both digests, the fence, and any pause or cancel.
  if(small()===true&&jobSize(request.plan).size==='small'){
   await beat(true);
   if(halt)return halted();
   return begin(mine,true);
  }
  say('HQ job · confirm the plan on this Mac');
  tell('confirm');
  let yes=false,waiting=true;
  const closing=new AbortController();
  const ask=Promise.resolve().then(()=>confirm(request,closing.signal)).then(v=>v===true,()=>false);
  // Keep the lease while a person reads. A pause, cancel or lost claim closes the dialog.
  const limit=(async()=>{for(const end=now()+confirmMs;waiting&&now()<end&&!halt;){await pause(1000);await beat()}return false})();
  yes=await Promise.race([ask,limit]);
  waiting=false;closing.abort();
  if(halt)return halted();
  // No, a closed dialog and a timeout are the same answer. Nothing runs.
  if(yes!==true)return fail('mac_declined');
  await beat(true);
  if(halt)return halted();
  return begin(mine,false);
 }
 // Records this Mac's own approval under this fence, saying honestly whether a person gave it, and moves to running.
 async function begin(mine,automatic){
  let recorded;
  try{({recorded}=await report({events:[{seq:seq(),kind:'mac_approved',details:{planSha256:mine,...(automatic?{automatic:true}:{})}}]}))}
  catch(e){return refused(e)}
  if(recorded!==1)return fail('mac_approval_unrecorded');
  try{if((await report({state:'running'}))?.state!=='running')return fail('hq_refused')}
  catch(e){return refused(e)}
  save({...job,phase:'running'});
  if(automatic){try{started()}catch{}tell('auto')}
  return null;
 }
 // An approved judge job. The plan is derived again and must equal the approved
 // one. It needs the same two approvals as any job, then only reads.
 async function approvedAssess(j,mine){
  let plan;
  try{
   plan=judgePlan(j.packet,listed(j.plan?.unavailable));
   if(!isDeepStrictEqual(plan,j.plan))throw new Refuse('plan_mismatch');
  }catch(e){return fail(...refusal(e))}
  const now_=usage()||{},hit=[plan.judge,plan.second].find(p=>Object.hasOwn(now_,p));
  if(hit)return fail('provider_exhausted','',[spentEvent({provider:hit,until:now_[hit]?.until})]);
  const stopped=await bothApprovals(mine,{goal:j.goal,plan:j.plan,planSha256:mine,assess:true,files:[],limits:plan.limits,preview:'',requests:[],count:2});
  if(stopped!==null)return stopped;
  say('HQ job · judging '+plan.component+' (read only)');
  const answers=[];
  // One judge after the other, each in its own clone. Neither sees the other's answer.
  for(const provider of [plan.judge,plan.second]){
   planning=new AbortController();
   let reply;
   try{reply=await judge({provider,spec:j.packet.spec},{signal:planning.signal,heartbeat:async()=>{await beat();if(halt)throw new Stop('Stopped by HQ.')}})}
   catch{reply=null}
   finally{planning=null}
   if(!halt&&reply?.exhausted?.provider===provider){spent=reply.exhausted;halt='exhausted'}
   if(!halt)await beat(true);
   if(halt)return halted();
   if(!reply?.answer||!Array.isArray(reply.answer.criteria)||!Array.isArray(reply.criteria)||!reply.criteria.length)
    return fail(['manifesto_mismatch','verdict_rejected'].includes(reply?.reason)?reply.reason:'judging_failed',typeof reply?.error==='string'?reply.error:'');
   answers.push({judge:provider,answer:reply.answer,criteria:reply.criteria});
  }
  // Both judges read the same revision, so they answered the same criteria.
  if(!isDeepStrictEqual(answers[0].criteria,answers[1].criteria))return fail('manifesto_mismatch');
  const candidate=assessReceipt({spec:j.packet.spec,plan,planSha256:mine,verdict:combine(answers[0],answers[1],answers[0].criteria),
   judgedAt:new Date(now()).toISOString(),unsafe});
  if(candidate.error)return fail(candidate.error);
  return record(j,candidate,'HQ job · verdict recorded · nothing was changed');
 }
 // The plan of a steward job: fixed by the packet alone. No agent plans it. A
 // check this Mac cannot run (no gh, or gh not signed in) fails here, before a
 // founder is asked to approve anything.
 function checkPlan(packet){
  const made=stewardPlan(identity(packet,{base:local.revision(),repository}));
  if(made.error)throw new Refuse(made.error);
  const why=steward.ready(made.plan.agent);
  if(why)throw new Refuse(stewardReasons.includes(why)?why:'steward_unavailable');
  return made.plan;
 }
 // An approved steward job. Derived again, equal to the approved plan, the same
 // two approvals as any job, then one read-only check and its report.
 async function approvedSteward(j,mine){
  let plan;
  try{
   plan=checkPlan(j.packet);
   if(!isDeepStrictEqual(plan,j.plan))throw new Refuse('plan_mismatch');
  }catch(e){return fail(...refusal(e))}
  const stopped=await bothApprovals(mine,{goal:j.goal,plan:j.plan,planSha256:mine,steward:true,files:[],limits:plan.limits,preview:'',requests:[],count:1});
  if(stopped!==null)return stopped;
  say('HQ job · '+stewards[plan.agent].name.toLowerCase()+' (read only)');
  const ranAt=new Date(now()).toISOString();
  planning=new AbortController();
  let reply;
  try{reply=await steward.run({agent:plan.agent,spec:j.packet.spec,ranAt},{signal:planning.signal,heartbeat:async()=>{await beat();if(halt)throw new Stop('Stopped by HQ.')}})}
  catch{reply=null}
  finally{planning=null}
  if(!halt)await beat(true);
  if(halt)return halted();
  if(!reply?.report)return fail(stewardReasons.includes(reply?.reason)?reply.reason:'steward_failed',typeof reply?.error==='string'?reply.error:'');
  const candidate=stewardReceipt({spec:j.packet.spec,plan,planSha256:mine,report:reply.report,ranAt,screen:screened,unsafe});
  if(candidate.error)return fail(candidate.error);
  return record(j,candidate,'HQ job · report recorded · nothing was changed');
 }
 // The plan of a part job: the plan file at the job's own commit, read here. No agent plans it.
 function partOf(packet,unavailable,ready){
  const spec=identity(packet,{base:local.revision(),repository});
  if(!parts)throw new Refuse('part_plan_unreadable');
  const made=partPlan({...spec,goal:packet.goal},{text:parts.source(spec.baseline,String(spec.plan)),team:current(),unavailable,delivery:ready});
  if(made.error)throw new Refuse(partReasons.includes(made.error)||['subscriptions_exhausted','packet_invalid'].includes(made.error)?made.error:'part_plan_unreadable',made.detail||'');
  const why=parts.ready(spec.baseline,made.plan.tasks[0].checks.split(', '));
  if(why)throw new Refuse(suiteReasons.includes(why)?why:'loop_tests_unavailable');
  return made.plan;
 }
 // An approved part job: derived again, equal to the approved plan, the same two approvals, then step by step.
 async function approvedPart(j,mine){
  let plan;
  try{
   plan=partOf(j.packet,listed(j.plan?.unavailable),plannedReady(j.plan));
   if(!isDeepStrictEqual(plan,j.plan))throw new Refuse('plan_mismatch');
  }catch(e){return fail(...refusal(e))}
  const now_=usage()||{},{builder,reviewer}=plan.tasks[0],hit=[builder,reviewer].find(p=>Object.hasOwn(now_,p));
  if(hit)return fail('provider_exhausted','',[spentEvent({provider:hit,until:now_[hit]?.until})]);
  const stopped=await bothApprovals(mine,{goal:j.goal,plan:j.plan,planSha256:mine,part:true,files:plan.paths,limits:plan.limits,preview:'',requests:[],count:1});
  if(stopped!==null)return stopped;
  say('HQ job · building '+plan.goal);
  running=plan;lastProgress=0;progressed=0;planning=new AbortController();
  let done,error;
  try{done=await parts.run({root,plan,halted:()=>Boolean(halt),say:text=>{say('HQ job · '+text);progress(text)},unsafe},planning.signal)}
  catch(e){error=e}finally{planning=null;running=null}
  if(!halt)await beat(true);
  if(halt)return halted();
  if(error)return fail(error instanceof Stop?'run_refused':'run_failed',error instanceof Stop?error.message:'');
  if(!done?.done?.length)return fail('part_nothing_passed',done?.why);
  let candidate;
  try{({candidate}=partReceipt({root,id:done.id,spec:j.packet.spec,planSha256:mine,unsafe}))}catch{return fail('evidence_invalid')}
  return record(j,candidate,'HQ job · '+done.done.length+' of '+done.of+' steps passed'+(opensPullRequest(j.plan)?' · opening the draft pull request next':' · patch kept on this Mac'));
 }
 async function approved(j){
  // Recompute from what HQ returned. Both digests must be this one.
  let mine='';
  try{mine=planDigest(j.packet?.spec,j.plan)}catch{}
  if(!digest.test(mine)||mine!==j.planSha256||mine!==j.approvedPlanSha256)return fail('digest_mismatch');
  save({...job,planSha256:mine});
  // Merges may have moved this checkout since the plan was made. The plan is still for its own commit.
  const moved=await align(j);
  if(moved!==null)return moved;
  if(isAssess(j.packet))return approvedAssess(j,mine);
  if(isSteward(j.packet))return approvedSteward(j,mine);
  if(isPart(j.packet))return approvedPart(j,mine);
  let plan,offer,planned=null;
  // A plan made here from prose is rebuilt from the text kept when it was made.
  // Never planned again: another Mac, or a reinstall, cannot run it.
  if(isProse(j.packet?.spec)){
   planned=plans.find(p=>p.goal===j.goal&&p.baseline===j.packet?.spec?.baseline&&p.planSha256===mine)||null;
   if(!planned)return fail('plan_unavailable');
  }
  try{
   // Derived around the same subscriptions the plan names as unavailable, so a
   // reset since then does not change it.
   ({plan,offer}=await derive(j.packet,planned,listed(j.plan?.unavailable),plannedReady(j.plan)));
   // The approved plan must be exactly what this checkout derives from the packet.
   if(!isDeepStrictEqual(plan,j.plan))throw new Refuse('plan_mismatch');
   objectives.defer(offer.token,now()+confirmMs+120000);
  }catch(e){return fail(...refusal(e))}
  // An agent the plan names ran out of tokens since. Never switched: a new plan needs new approvals. The free tier at
  // its limit is different when the approved plan already names who takes over.
  const now_=usage()||{},hit=plan.tasks.flatMap(t=>[t.builder,t.reviewer]).find(p=>Object.hasOwn(now_,p)&&!(p==='cloud'&&covered(plan)));
  if(hit)return fail('provider_exhausted','',[spentEvent({provider:hit,until:now_[hit]?.until})]);
  const stopped=await bothApprovals(mine,{goal:j.goal,plan:j.plan,planSha256:mine,files:plan.tasks.flatMap(t=>t.files),
   limits:plan.limits,preview:offer.preview,requests:offer.jobs.map(x=>x.request),count:offer.count});
  if(stopped!==null)return stopped;
  return run(j,offer,mine,planningOf(planned));
 }
 async function run(j,offer,mine,planning=null){
  say('HQ job · running the approved plan');
  running=j.plan;
  lastProgress=0;progressed=0;
  let result,error;
  try{
   // Corrections are fixed by the approved plan: two per task, as the plan's limits say.
   const notes=agentNotes(j.plan),options={maxRepairs:2,...(notes?{notes}:{}),heartbeat:async()=>{await beat();if(halt)throw new Stop('Stopped by HQ.')}},{loop}=j.plan;
   // Rounds, hours and tests are the approved plan's. One approval, one run: the loop is that run.
   result=loop?await objectives.repeat(offer.token,{...options,rounds:Number(loop.rounds),hours:Number(loop.hours),until:loop.until,onRound:round,
     test:request=>suites.run({...request,base:j.plan.base,names:loop.until})})
    :await objectives.start(offer.token,true,options);
  }catch(e){error=e}finally{running=null}
  // What the run used so far, also when it stopped early: one bounded event, no CLI text.
  const used=result?.id?jobUsage({root,id:result.id,ids:result.ids,plan:j.plan,planning}):null;
  const usedEvent=used?[{kind:'usage',details:used}]:[];
  if(halt)return halted(usedEvent);
  if(error)return fail(error instanceof Stop?'run_refused':'run_failed',error instanceof Stop?error.message:'');
  if(!result?.complete)return loopReasons.includes(result?.reason)?fail(result.reason,result.message,usedEvent)
   :runCauses.includes(result?.cause)?fail(result.cause,result.note||result.message,usedEvent):fail('run_incomplete',result?.message,usedEvent);
  let candidate;
  try{candidate=receipt({root,id:result.id,spec:j.packet.spec,planSha256:mine,starts:result.starts,evidence,usage:used})}
  catch{return fail('evidence_invalid')}
  // The same summary as a last progress event. The receipt carries it too, so a lost event loses nothing.
  if(used)try{await report({events:[{seq:seq(),kind:'usage',details:used}]})}catch{}
  return record(j,candidate,delivery&&opensPullRequest(j.plan)?'HQ job · result recorded · opening the draft pull request next':'HQ job · result recorded · patches kept on this Mac');
 }
 async function record(j,candidate,done){
  for(let attempt=0;;attempt++){
   try{
    await call('result',{...claim(),candidate});
    // A plan that ends in a pull request is announced once, when that is settled.
    if(isAssess(j.packet)||isSteward(j.packet)||!delivery||!opensPullRequest(j.plan))tell(isAssess(j.packet)?'verdict':isSteward(j.packet)?'report':'result');
    plans=plans.filter(p=>p.goal!==j.goal);
    save(null);
    return say(done);
   }catch(e){
    if(e.code)return refused(e);
    if(attempt>=2)return fail('hq_unreachable');
    await pause(1500);await beat(true);
    if(halt)return halted();
   }
  }
 }
 // A finished job HQ handed back to open its pull request: the approved plan said so, or a
 // founder asked. No agent starts. Everything is worked out again from this Mac's own files
 // and must equal the receipt HQ holds. Whatever goes wrong, the job keeps its result.
 // This job's result as this Mac's own files give it, equal to the one HQ holds, or null.
 function ownResult(j,mine){
  const id=j.candidate.receipt.objective,{spec}=j.packet;
  try{
   const own=receipt({root,id,spec,planSha256:mine,evidence}),{started}=JSON.parse(readFileSync(join(root,'objective-'+id,'objective.json'),'utf8'));
   return own.artifactSha256===j.candidate.artifactSha256&&own.verificationKey===j.candidate.verificationKey&&own.receipt.base===spec.baseline&&j.plan.base===spec.baseline?{...own,started}:null;
  }catch{return null}
 }
 async function prepared(j){
  const kept=reason=>({state:'kept',reason});
  if(!delivery||isAssess(j.packet)||isSteward(j.packet)||!Array.isArray(j.plan?.tasks))return kept('delivery_failed');
  const spec=j.packet?.spec;
  let mine='';
  try{mine=planDigest(spec,j.plan)}catch{}
  if(!digest.test(mine)||mine!==j.planSha256||mine!==j.approvedPlanSha256)return kept('digest_mismatch');
  if(spec?.repository!==repository||!valid(j.candidate?.receipt?.objective))return kept('delivery_failed');
  // Neither the plan nor a founder asked for this.
  if(!opensPullRequest(j.plan)&&!valid(j.candidate.delivery?.by))return kept('not_requested');
  if(isPart(j.packet))return preparedPart(j,mine);
  const id=j.candidate.receipt.objective,own=ownResult(j,mine);
  if(!own)return kept('patch_changed');
  const {started}=own;
  const files=j.plan.tasks.flatMap(t=>t.files),{patches,tests,tree}=own.receipt;
  const why=delivery.ready(spec.baseline);
  if(why)return kept(why);
  planning=new AbortController();
  try{
   return await delivery.open({record:join(root,'objective-'+id,'delivery.json'),goal:j.goal,base:spec.baseline,tree,files,started:Number.isFinite(started)?started:0,
    patches:patches.map(p=>({file:join(root,p.session,'task-'+p.task,'round-'+p.round,'draft.patch'),sha256:p.sha256})),
    text:pullRequestText({goal:j.goal,title:named,plan:j.plan,patches,tests,open:openPoints(root,patches),screen:screened}),unsafe},planning.signal);
  }finally{planning=null}
 }
 // The draft of a part job: one patch, checked again against the receipt HQ holds and the files the approved plan names.
 async function preparedPart(j,mine){
  const id=j.candidate.receipt.objective,{spec}=j.packet,kept=reason=>({state:'kept',reason});
  let own;
  try{own=partReceipt({root,id,spec,planSha256:mine,unsafe})}catch{return kept('patch_changed')}
  const {candidate,file,started}=own;
  if(candidate.artifactSha256!==j.candidate.artifactSha256||candidate.verificationKey!==j.candidate.verificationKey||j.plan.base!==spec.baseline)return kept('patch_changed');
  const why=delivery.ready(spec.baseline);
  if(why)return kept(why);
  planning=new AbortController();
  try{
   return await delivery.open({record:join(root,'part-'+id,'delivery.json'),goal:j.goal,base:spec.baseline,tree:candidate.receipt.tree,files:candidate.receipt.patches[0].files,started:Number.isFinite(started)?started:0,
    // The plan file is changed only by this Mac's own ticks.
    may:f=>f===j.plan.source||mayChange(f,j.plan.paths),patches:[{file,sha256:candidate.artifactSha256}],
    text:partText({goal:j.goal,plan:j.plan,receipt:candidate.receipt,screen:screened,address:hqAddress}),unsafe:partUnsafe(unsafe)},planning.signal);
  }finally{planning=null}
 }
 async function deliver(j){
  save({...job,phase:'delivering'});
  say('HQ job · opening the draft pull request');
  let done;
  try{done=await prepared(j)}catch{done={state:'kept',reason:'delivery_failed'}}
  // A lost claim or lost contact: HQ hands the job out again, and the next try finds what this one made.
  if(halt==='stale'||halt==='unreachable'){halt=null;save(null);return say('HQ job · contact lost · the pull request is checked again later')}
  if(halt&&done.state!=='opened')done={state:'kept',reason:'stopped_on_mac'};
  const opened=done.state==='opened';
  for(let attempt=0;;attempt++){
   try{await call('result',{...claim(),delivery:done,...(opened&&delivery?.ship&&!isPart(j.packet)?{ship:true}:{})});break}
   catch(e){
    // Refused after an answer that got lost: HQ already has it. Refused otherwise: HQ asks again.
    if(e.code||attempt>=2){save(null);return say(e.code==='stale_claim'&&attempt?'HQ job · '+(opened?'draft pull request opened':'pull request not opened'):'HQ job · the pull request is checked again later')}
    await pause(1500);await beat(true);
   }
  }
  if(opened||done.reason!=='stopped_on_mac')tell(opened?'opened':'kept');
  save(null);
  return say('HQ job · '+(opened?'draft pull request '+String(done.url).split('/').at(-1)+' opened':'pull request not opened · '+String(done.reason).replaceAll('_',' ')));
 }
 // A step of the open pull request, handed out by HQ: check it, merge it because a founder pressed Merge, close it
 // because a newer version replaced it, or look whether HQ's deployment finished. No agent starts.
 async function shipping(j){
  const {ship:asked,delivery:open}=j.candidate,step={checking:'check',merging:'merge',closing:'close',merged:'watch'}[asked?.state];
  const ask={step,number:open.number,branch:open.branch,head:open.commit,fresh:asked.fresh===true,next:asked.next,merge:asked.merge};
  const blocked=reason=>step==='close'?{state:'open',reason}:{state:'blocked',reason};
  if(step==='watch')return delivery.ship({ask,own:null,unsafe},planning.signal);
  let mine='';
  try{mine=planDigest(j.packet?.spec,j.plan)}catch{}
  if(!digest.test(mine)||mine!==j.planSha256||mine!==j.approvedPlanSha256)return blocked('digest_mismatch');
  if(!step||j.packet.spec.repository!==repository||!valid(j.candidate.receipt?.objective)||isAssess(j.packet)||isSteward(j.packet)||isPart(j.packet))return blocked('ship_failed');
  const own=ownResult(j,mine);
  if(!own)return blocked('patch_changed');
  const why=delivery.ready(j.packet.spec.baseline);
  if(['gh_missing','gh_not_signed_in'].includes(why))return step==='close'?null:blocked(why);
  const {patches,tree}=own.receipt;
  return delivery.ship({ask,unsafe,own:{goal:j.goal,base:j.packet.spec.baseline,tree,files:j.plan.tasks.flatMap(t=>t.files),record:join(root,'objective-'+j.candidate.receipt.objective,'ship.json'),
   patches:patches.map(p=>({file:join(root,p.session,'task-'+p.task,'round-'+p.round,'draft.patch'),sha256:p.sha256}))}},planning.signal);
 }
 async function ship(j){
  save({...job,phase:'delivering'});
  const {state}=j.candidate.ship;
  if(state!=='merged')say('HQ job · '+({checking:'checking the pull request against main',merging:'merging the pull request',closing:'closing the replaced pull request'}[state]||'looking at the pull request'));
  let done=null;
  planning=new AbortController();
  try{done=await shipping(j)}catch{}finally{planning=null}
  // No answer is honest when this Mac does not know: HQ asks again, and the next try looks first.
  const lost=halt==='stale'||halt==='unreachable';halt=null;
  if(lost||!done){save(null);return say('HQ job · the pull request is looked at again later')}
  for(let attempt=0;;attempt++){
   try{await call('result',{...claim(),ship:done});break}
   catch(e){
    if(e.code||attempt>=2){save(null);return say('HQ job · the pull request is looked at again later')}
    await pause(1500);await beat(true);
   }
  }
  if(done.state==='merged'&&state==='merging')tell('merged');
  save(null);
  return say('HQ job · '+({checked:'checks passed · Merge is offered in HQ',blocked:'pull request not merged · '+String(done.reason).replaceAll('_',' '),merged:'pull request merged',closed:'pull request closed',open:'pull request left open'}[done.state]||'Waiting for HQ jobs'));
 }
 async function take(j){
  if(!valid(j?.goal)||!Number.isSafeInteger(j.fence)||j.fence<1)return say('HQ job ignored · malformed claim');
  save({goal:j.goal,fence:j.fence,phase:'held',seq:1,planSha256:null});
  halt=null;lastOk=lastBeat=now();named=jobTitle(j);
  if(j.control==='pause'||j.control==='cancel')return acknowledge(j.control);
  if(j.state==='candidate_ready')return delivery?.ship&&j.candidate?.delivery?.state==='opened'&&j.candidate.ship?ship(j):deliver(j);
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
   const {job:next}=await call('claim',ask);
   if(!next)return 'Waiting for HQ jobs';
   return await take(next);
  }finally{active=false}
 }
 // One event for each round of a loop, with room for progress lines again after it.
 function round({round:n,of,outcome,text}){
  if(job?.phase!=='running'||halt)return;
  progressed=0;
  report({events:[{seq:seq(),kind:'round',details:{round:String(n),of:String(of),outcome,text:screened(text,300)}}]}).catch(e=>{if(e.code==='stale_claim')stopNow('stale')});
 }
 // Bounded, screened progress. Dropped rather than delayed.
 function progress(text){
  const line=screened(text,160);
  if(!line||job?.phase!=='running'||halt||progressed>=200||now()-lastProgress<progressMs)return;
  lastProgress=now();progressed++;
  report({events:[{seq:seq(),kind:'progress',details:{text:line}}]}).catch(e=>{if(e.code==='stale_claim')stopNow('stale')});
 }
 return {tick,beat,observe,progress,
  stop(){if(job&&live.includes(job.phase))stopNow('mac')},
  // A CLI this job started reported its subscription out of tokens. Stop the task.
  // True when the job takes it: it stops, and its own notification says why.
  exhausted(entry){
   // The approved plan names who takes over from the cloud model, so its limit does not end the job.
   if(entry?.provider==='cloud'&&job?.phase==='running'&&covered(running))return false;
   // A part keeps the steps that passed: its runner ends by itself when an agent runs out.
   if(job?.phase==='running'&&running?.kind==='part')return false;
   if(job&&['held','running'].includes(job.phase)&&!halt&&entry?.provider){spent=entry;stopNow('exhausted');return true}return false},
  get lease(){return job&&live.includes(job.phase)&&!halt?claim():null},
  get phase(){return job?.phase||'idle'},get busy(){return active}};
}
