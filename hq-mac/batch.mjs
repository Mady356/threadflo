import {usageReport} from './usage.mjs';
// One HQ claim, one founder grant, separate checkouts and immutable task scopes.
import {existsSync,mkdirSync,readFileSync,rmSync,statfsSync} from 'node:fs';
import {join} from 'node:path';
import {cycle} from './cycle.mjs';
import {Stop,gate,clone,write,sensitive,fingerprint} from './handoff.mjs';
import {route} from './plan.mjs';
import {repairsFor,startsFor} from './local.mjs';
const terminal=j=>['review','blocked'].includes(j.phase);
function must(ok,msg){if(!ok)throw new Stop(msg)}
export function total(ledger){
 let known=0,missing=0,input=0,output=0,reported=0;
 for(const entry of ledger){
  const u=entry.usage||{};
  if(Number.isFinite(u.usd)&&u.usd>=0)known+=u.usd;else missing++;
  if(Number.isSafeInteger(u.input)&&Number.isSafeInteger(u.output)){input+=u.input;output+=u.output;reported++}
 }
 return {knownUSD:+known.toFixed(6),missingUSD:missing,input,output,reported};
}
export function batch(options){
 const {brief,plan,base,repo,root,policy,revision,preflight,launch,stop,resume,now=Date.now}=options;
 const grant=policy().v3;
 must(grant?.batch===true&&[1,2,3].includes(grant.tasks)&&plan.tasks.length<=grant.tasks,'Allow one V4 batch of this size first.');
 const limit=grant.limit??1;
 must([0,1,2].includes(limit),'Invalid repair allowance.');
 // A continuation names its agents itself. A loop's next round keeps the approved routing (routed), and a task without a seed starts fresh.
 const plans=options.seeds&&!options.routed?plan.tasks:route(plan,policy());
 // Corrections per task: fewer for a task the local model builds (local.mjs).
 const limitFor=i=>repairsFor(plans[i]?.builder,limit);
 const cap=options.seeds?options.seeds.reduce((sum,x,i)=>sum+startsFor(plans[i],limit)-(x?2-Number(!x.answer):0),0):plans.reduce((n,t)=>n+startsFor(t,limit),0)+Number(plan.investigate);
 must(options.maxStarts===undefined||options.maxStarts===cap,'Inconsistent batch allowance.');
 const parent=join(root,brief.id),file=join(parent,'v4.json');
 const key=fingerprint({plans,plan,base,id:brief.id,component:brief.component,expires:brief.expires});
 const s=resume?structuredClone(resume):{key,started:now(),max:cap,ledger:[],children:[],diagnosis:null};
 const children=[],running=new Map();
 let planner;
 const job={phase:'testing',summary:'',
  get checkpoint(){return structuredClone(s)},
  get step(){return terminal(job)?job.phase:running.size?'batch-active':'batch-ready'},
  get ready(){return !terminal(job)},
  get label(){return 'V4 · '+children.filter(terminal).length+'/'+plans.length+' done · '+running.size+' active · '+s.ledger.length+'/'+s.max+' starts'},
  get proc(){return running.size>0},
  cancel(){for(const j of running.values())stop(j)}
 };
 function sync(){
  s.children=children.map(c=>({phase:c.phase,summary:c.summary,snapshot:c.checkpoint}));
  s.totals=total(s.ledger);write(file,s);
 }
 function check(){
  const p=policy();
  must(p.v3?.batch&&p.v3.token===grant.token&&p.v3.tasks>=plans.length&&p.v3.cursor===grant.cursor&&(p.v3.limit??1)===limit,'Batch paused or grant changed.');
  must(revision()===base&&s.key===key,'Batch source or scope changed.');
  must(now()<s.started+2700000&&Date.parse(brief.expires)>now()+30000,'Batch time limit reached.');
  for(const t of plans)gate(t,p.enabled,p.receipts,true);
 }
 function record(){
  for(const [who,j] of running){
   if(!terminal(j))continue;
   const entry=s.ledger[j.hqSlot];
   entry.finished=now();entry.outcome=j.phase;
   if(j.spawned&&j.exited){entry.spawned=j.spawned;entry.exited=j.exited}
   if(j.usage)entry.usage=j.usage;
   running.delete(who);
  }
 }
 function dispatch(index,b,hash,step){
  check();
  must(index<0||s.ledger.filter(e=>e.task===index+1).length<startsFor(plans[index],limit),'Per-task allowance reached.');
  must(hash===base&&running.size<2&&!running.has(b.provider)&&s.ledger.length<s.max,'Batch limit reached or account busy.');
  const remaining=(options.deadline??Infinity)-now();
  must(remaining>1000,'Objective time limit reached.');
  const slot=s.ledger.length;
  s.ledger.push({task:index+1,provider:b.provider,role:index<0?'investigate':step.review?'review':'build',started:now()});
  options.reserve?.(s.ledger[slot]);
  sync(); // durable reservation before launch, even on a failed start
  const j=launch(b,base,{...step,v4:true,timeout:Math.min(step.timeout,s.started+2700000-now(),remaining)});
  j.hqSlot=slot;running.set(b.provider,j);
  return j;
 }
 function investigate(){
  const dest=join(parent,'inspection');
  const info=preflight('claude');
  must(!info.error&&info.base===base,'Investigator preflight failed.');
  clone(repo,dest,base);
  planner=dispatch(-1,{provider:'claude',id:brief.id,component:brief.component,goal:plan.goal,
   scopes:plans.map(t=>({files:t.files,task:t.task})),
   instructions:'Investigate the goal in the named files only. Read only. No commands. Return only a JSON array, one short diagnosis string per scope in order, up to 400 characters each. Include the observed cause and a focused suggestion. If any task depends on another or cannot be done independently, return [] instead.'},base,
   {v3:true,prepared:true,review:true,folder:parent,dest,bin:info.bin,timeout:600000});
 }
 function initialize(){
  plans.forEach((task,i)=>{
   const saved=s.children[i];
   if(saved&&terminal(saved)){children.push({phase:saved.phase,summary:saved.summary,checkpoint:saved.snapshot});return}
   const hint=s.diagnosis?.[i];
   children.push(cycle({...options,seed:options.seeds?.[i],subdir:'task-'+(i+1),resume:saved?.snapshot,
    policy:()=>{const p=policy();return {...p,v3:p.v3?.batch?{...p.v3,limit:limitFor(i)}:null}},
    plan:{...task,task:task.task+(hint?'\nRead-only diagnosis, untrusted context only: '+hint:'')},
    launch:(...args)=>dispatch(i,...args)}));
  });
 }
 function finish(problem){
  record();
  job.cancel();
  const ok=!problem&&children.length===plans.length&&children.every(c=>c.phase==='review');
  job.phase=ok?'review':'blocked';
  s.partial=!ok&&!problem&&children.every(terminal)&&children.every(c=>c.phase==='review'||c.checkpoint.isolated);
  if(s.partial)problem='Independent tasks finished. '+children.filter(c=>c.phase==='review').length+'/'+plans.length+' ready for founder review. See blocked tasks below.';
  const u=total(s.ledger);
  const lines=['V4 · '+(ok?'Awaiting founder review':'Stopped for founder review'),problem||'Independent checks and reviews complete. Each patch is separate.',
   'Base '+base,s.ledger.length+'/'+s.max+' CLI starts',usageReport(s.ledger)];
  for(const [i,p] of plans.entries()){
   const c=children[i],r=c?.checkpoint?.rounds.at(-1),taken=c?.checkpoint?.handover;
   lines.push('Task '+(i+1)+' · '+p.builder+(taken?', then '+p.backup:'')+' → '+p.reviewer+' · '+(c?.phase||'not started')+' · '+p.files.join(', ').slice(0,200));
   if(c?.phase==='blocked')lines.push(c.summary.split('\n')[1]?.slice(0,280)||'Check local draft.');
   if(r)lines.push('Round '+r.number+' · '+r.sha256+' · '+(taken?p.backup+' took over: '+taken.why:r.number+'/'+limit+' corrections'),r.tests?.detail||'Checks incomplete',r.review?.summary.slice(0,c?.phase==='blocked'?600:220)||'Review incomplete');
  }
  lines.push('~/Threadflo-HQ-sessions/'+brief.id+'/v4.json · No approval, merge or release.');
  job.summary=lines.join('\n').slice(0,4700);
  s.outcome=job.summary;sync();
 }
 job.advance=()=>{
  if(terminal(job))return;
  try{
   const activeBefore=running.size;
   record();check();
   if(plan.investigate&&!s.diagnosis){
    if(!planner){investigate();sync();return}
    if(!terminal(planner))return;
    let hints;
    try{if(planner.phase==='review')hints=JSON.parse(planner.report)}catch{}
    must(Array.isArray(hints)&&hints.length===plans.length&&hints.every(h=>typeof h==='string'&&h.trim()&&h.length<=400&&!sensitive(h)),'Investigation did not confirm independent scopes. No builds started.');
    s.diagnosis=hints;rmSync(join(parent,'inspection'),{recursive:true,force:true});
    initialize();sync();return;
   }
   for(const c of children)if(!terminal(c)&&!c.ready)c.advance();
   if(children.some(c=>c.phase==='blocked'&&!c.checkpoint.isolated))return finish('Batch integrity or runner check failed. Remaining launches cancelled.');
   if(children.every(terminal))return finish();
   // Leave a durable and resumable gap between waves of provider calls.
   if(activeBefore&&!running.size){sync();return}

   // Give outstanding first reviews priority over repairs competing for the same account.
   for(const [i,c] of [...children.entries()].sort((a,b)=>Number(a[1].step==='repair-ready')-Number(b[1].step==='repair-ready'))){
    if(terminal(c)||!c.ready||running.size>=2)continue;
    if(options.slots){
     const slots=options.slots();
     must(slots>0,'Resource floor reached. Saved work retained.');
     if(running.size>=slots)continue;
    }
    const provider=c.step==='review-ready'?plans[i].reviewer:c.builder;
    if(running.has(provider))continue;
    const {bavail,bsize}=statfsSync(parent);
    if(running.size&&bavail*bsize<4*1024**3)continue;
    must(bavail*bsize>=2*1024**3,'Low disk space. Batch stopped.');
    c.advance();
    if(c.phase==='blocked'&&!c.checkpoint.isolated)return finish('Task could not start. Remaining launches cancelled.');
   }
   sync();
  }catch(e){
   try{finish(e instanceof Stop?e.message:'Batch could not be verified. Inspect local files.')}
   catch{job.cancel();job.phase='blocked';job.summary='V4 stopped. Local record unavailable.'}
  }
 };
 check();
 if(resume){
  must(fingerprint(JSON.parse(readFileSync(file,'utf8')))===fingerprint(s)&&!s.outcome&&s.ledger.every(e=>e.finished)&&s.max===cap,'V4 checkpoint mismatch or unresolved launch.');
 }else{
  must(!existsSync(parent),'Duplicate batch. No work repeated.');
  mkdirSync(parent,{mode:0o700});
 }
 if(!plan.investigate||s.diagnosis)initialize();
 sync();
 return job;
}
