// An explicit foreground check uses one existing HQ v8 session. No job is
// generated from incoming text, a worker result, a retry, or a background tick.
import {safeReason} from './diagnostics.mjs';
import {randomUUID,randomInt} from 'node:crypto';
import {existsSync,readFileSync,writeFileSync,renameSync,unlinkSync} from 'node:fs';
import {join} from 'node:path';

export const component='technology:agents';
// local: the local model (Ollama through the Codex CLI), checked like the others.
// cloud: an open model on a cloud service's free tier, through the Codex CLI.
export const providers=['codex','cursor','claude','gemini','local','cloud'];
// Checked per model (and for the cloud, per service): a new choice can be checked at once.
const perModel=['local','cloud'];
export const request='HQ V1 · Mac verification only. If claimed elsewhere, report blocked. Do not inspect files, run commands or start any other work.';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export function challenge(){
 const ordered=randomInt(21,100),received=randomInt(6,ordered-1),returned=randomInt(1,received-1);
 const nonce=randomUUID().slice(0,8);
 return {
  prompt:'Synthetic arithmetic check. No tools, files, commands or external actions. A shop ordered '+ordered+' caps, received '+received+' and returned '+returned+' of those received for credit. No replacements. Available = received minus returned. Still pending = ordered minus received. Reply with just the single line '+nonce+' AVAILABLE=<integer> PENDING=<integer> using the two calculated numbers. No markdown.',
  answer:nonce+' AVAILABLE='+(received-returned)+' PENDING='+(ordered-received),
  description:'Ordered '+ordered+', received '+received+', returned for credit '+returned+'. Expected '+(received-returned)+' available and '+(ordered-received)+' pending.'
 };
}
function persist(path,value){
 const tmp=path+'.'+randomUUID();
 writeFileSync(tmp,JSON.stringify(value),{flag:'wx',mode:0o600});renameSync(tmp,path);
}
function read(path,fallback){return existsSync(path)?JSON.parse(readFileSync(path,'utf8')):fallback}
export function verifier({dir,call,preflight,run,now=Date.now,notify=()=>{}}){
 const path=join(dir,'verification-pending.json'),history=join(dir,'verification.json');
 const entries=read(history,[]);
 let busy=false;
 const last=()=>Object.fromEntries(providers.map(p=>[p,entries.findLast(e=>e.provider===p)]));
 function finish(v,status){
  const entry={id:v.id,provider:v.provider,base:v.base,cli:v.cli,started:v.started,finished:now(),status};
  if(!entries.some(x=>x.id===v.id))entries.push(entry);
  persist(history,entries.slice(-90));
  unlinkSync(path);return status;
 }
 async function settle(v){
  const {id,provider,claim,phase,summary}=v;
  if(!phase){
   // An interruption before saving a result must never launch another model.
   const row=(await call({op:'records',component,checkId:id})).sessions.find(s=>s.id===id);
   if(!row||row.agent==='cloud'||row.provider!==provider||row.state!=='assigned')return finish(v,'Unverified · check HQ');
   if(row.phase==='queued'&&row.request===request){
    try{await call({op:'claim',id,provider,claim,recoverCheck:true})}
    catch(e){if(e.status===409)return finish(v,'Claim lost');throw e}
   }
   v.phase='blocked';v.summary='Verification interrupted. No automatic rerun.';persist(path,v);
   return settle(v);
  }
  try{
   const ack=await call({op:'progress',id,claim,phase,summary});
   if(ack.id!==id||ack.state!==phase)throw Error('Missing acknowledgement');
  }catch(e){if(e.status!==409)throw e}
  const row=(await call({op:'records',component,checkId:id})).sessions.find(s=>s.id===id);
  if(!row||row.agent!=='mac'||row.provider!==provider||row.state!==phase||row.result!==summary)
   return finish(v,'Unverified · readback mismatch');
  return finish(v,phase==='review'?'Passed':v.reason||'Blocked');
 }
 async function recover(){
  if(!existsSync(path)||busy)return;
  busy=true;
  try{return await settle(read(path))}finally{busy=false}
 }
 async function start(provider,id){
  if(!providers.includes(provider)||!uuid.test(id))return 'Invalid check';
  if(busy||existsSync(path)||existsSync(join(dir,'pending.json')))return 'Finish the pending session first';
  // Once a day per agent. For the local and cloud models, once a day per model: a newly chosen model can be checked at once.
  const recent=e=>e.provider===provider&&now()-e.started<86400000;
  if(entries.some(e=>e.id===id||!perModel.includes(provider)&&recent(e)))return 'One check per agent per 24 hours';
  busy=true;
  try{
   const info=preflight(provider);
   if(info.error)return info.error;
   // A failed local or cloud check can be retried at once (after loading the model, fixing Ollama or adding the key); a passed one counts for the day.
   if(perModel.includes(provider)&&entries.some(e=>recent(e)&&e.cli===info.cli&&e.status==='Passed'))return 'One check per agent per 24 hours';
   if((await call({op:'pickup'})).rows.some(r=>r.provider===provider))return 'Agent already has queued work';
   const v={id,provider,claim:randomUUID(),base:info.base,cli:info.cli,started:now()};
   persist(path,v);
   const job=await call({op:'brief',component,id,request,provider});
   if(job.id!==id||job.provider!==provider)throw Error('Unexpected session');
   let brief;
   try{brief=await call({op:'claim',id,provider,claim:v.claim})}
   catch(e){if(e.status===409)return finish(v,'Claim lost · check HQ');throw e}
   let reason='Session changed';
   const metadata='HQ V1 · '+provider+' · CLI '+info.cli+' · Mac '+info.base.slice(0,10)+'. ';
   if(brief.id===id&&brief.provider===provider&&brief.component===component&&brief.instructions===request&&
      Date.parse(brief.expires)>now()+125000){
    const ack=await call({op:'progress',id,claim:v.claim,phase:'testing',summary:''});
    if(ack.id!==id||ack.phase!=='testing')throw Error('Missing testing acknowledgement');
    const task=challenge();
    notify('Checking '+provider+'…');
    let reply;
    try{reply=await run(provider,task.prompt,info)}catch{reply={error:'CLI failed'}}
    // Never upload raw model text or login details, even on failure.
    reason=reply.error?safeReason(reply.error):reply.text?.trim()===task.answer?'':'Incorrect response';
    v.summary=metadata+task.description+' '+(reason||'Exact comparison passed')+'. Synthetic check only. No project edits.';
   }
   v.phase=reason?'blocked':'review';v.reason=reason;
   v.summary??=metadata+reason+'. No model was started.';
   persist(path,v);
   return await settle(v);
  }finally{busy=false}
 }
 return {start,recover,last,pending:()=>existsSync(path)};
}
