import {desk} from './operations.mjs';
import {outbox} from './sync.mjs';
import {planner} from './planner.mjs';
import {recovery} from './recovery.mjs';
import {autopilot} from './loops.mjs';
import {coordinator} from './objective.mjs';
import {Stop} from './handoff.mjs';
import {createInterface} from 'node:readline';
import {join} from 'node:path';
import {homedir} from 'node:os';
import {queue} from './queue.mjs';
import {verifier,providers} from './checks.mjs';
import * as local from './agents.mjs';
process.umask(0o077);
const send=value=>process.stdout.write(JSON.stringify(value)+'\n');
let exiting=false,seq=0,waiting,enabled=[],ready={},nextProbe=0,timer,running=false;
function rpc(body){
 return new Promise((resolve,reject)=>{
  const n=++seq;
  const timeout=setTimeout(()=>{waiting=null;reject(Error('timeout'))},25000);
  waiting={n,done(msg){
   clearTimeout(timeout);waiting=null;
   if(msg.status===200)resolve(msg.data);
   else reject(Object.assign(Error('Unavailable'),{status:msg.status}));
  }};
  send({n,body});
 });
}
const checks=verifier({
 dir:join(homedir(),'Library/Application Support/Threadflo HQ'),call:rpc,
 preflight:local.preflight,run:local.verifyCLI,notify:checking=>send({checking})
});
const objectives=coordinator({
 dir:join(homedir(),'Library/Application Support/Threadflo HQ'),
 root:join(homedir(),'Threadflo-HQ-sessions'),repo:process.cwd(),
 call:rpc,local,receipts:()=>checks.last(),notify:state=>send({objectiveState:state})
});
const retries=recovery({
 dir:join(homedir(),'Library/Application Support/Threadflo HQ'),
 root:join(homedir(),'Threadflo-HQ-sessions'),repo:process.cwd(),
 local,receipts:()=>checks.last(),notify:state=>send({objectiveState:state})
});
let objectiveMode=false,connected6=false,reviewPlan=null;
const options={dir:join(homedir(),'Library/Application Support/Threadflo HQ'),root:join(homedir(),'Threadflo-HQ-sessions'),repo:process.cwd(),local,call:rpc};
const box=outbox(options),plans=planner(options);
const remember=ref=>{try{box.add(ref)}catch{send({syncState:'Check local archive · sync pending'})}};
let operations7=false;
const desk7=desk({...options,receipts:()=>checks.last(),objectives,remember,notify:objectiveState=>send({objectiveState})});
const loops8=autopilot({...options,desk:desk7,objectives,remember,authorize:loopJob=>send({loopJob}),notice:loopNotice=>send({loopNotice})});
async function housekeeping(){
 try{
  if(operations7){await loops8.recover();if(!enabled.length&&!v3)await loops8.attention()}
  box.discover();
  const {failed,sent}=await box.flush();
  if(!connected6)return;
  const result=await plans.poll()||(operations7?await desk7.house():null);
  send({syncState:failed?'Sync pending · retrying':result||(sent?'Results confirmed in HQ':'Connected · planning available'),notice:!!(result||sent)});
 }catch{send({syncState:'Sync pending · check HQ and GitHub'})}
}
async function handleObjective(msg){
 if(objectiveMode||verifying||exiting||enabled.length||v3){send({objectiveEnd:'Pause ordinary pickup first.'});return}
 objectiveMode=true;clearTimeout(timer);
 try{
  while(running&&!exiting)await new Promise(r=>setTimeout(r,60));
  clearTimeout(timer);
  if(exiting||enabled.length||v3||checks.pending())throw new Stop('Wait for the current work to finish.');
  if(msg.loopPreview===true||msg.loopStart){
   if(!connected6||!operations7)throw new Stop('Enable private sync and Continuous discovery first.');
   reviewPlan=null;
   if(msg.loopPreview)send({objectiveOffer:await loops8.prepare()});
   else send({objectiveEnd:await loops8.start(msg.loopStart),loopFinished:true});
  }else if(msg.deskPreview===true||msg.deskStart){
   if(!connected6||!operations7)throw new Stop('Enable private sync and Operations first.');
   reviewPlan=null;
   if(msg.deskPreview)send({objectiveOffer:{...await desk7.prepare(),desk:true}});
   else send({objectiveEnd:await desk7.execute(msg.deskStart,msg.repairs)});
  }else if(msg.planPreview===true){
   if(!connected6)throw new Stop('Enable private sync first.');
   const p=await plans.selected();
   const offer=await objectives.prepare(p.text,p.id);
   reviewPlan={id:p.id,token:offer.token};
   offer.preview='V6 · '+p.scanned+' files inspected · '+p.prs+' recent PRs screened. '+p.dependency+'\n'+p.items.filter(i=>!i.blocked).map(i=>i.path+' · '+i.baseline).join('\n')+'\n\n'+offer.preview;
   send({objectiveOffer:offer});
  }else if(msg.reviewPreview!==undefined){
   send({reviewOffer:retries.prepare(msg.reviewPreview,msg.continuation===true)});
  }else if(msg.reviewStart){
   const result=await retries.run(msg.reviewStart,msg.continuation===true);
   remember({id:result.id,type:msg.continuation?'continuation':'review'});
   send({objectiveEnd:result.message});
  }else if(msg.objectivePreview!==undefined){
   reviewPlan=null;const offer=await objectives.prepare(msg.objectivePreview);
   send({objectiveOffer:offer});
  }else{
   if(reviewPlan){
    if(!connected6||reviewPlan.token!==msg.objectiveStart||(await plans.selected()).id!==reviewPlan.id)throw new Stop('Selected plan changed. Preview again.');
    reviewPlan=null;
   }
   const result=await objectives.start(msg.objectiveStart,msg.repairs);
   remember({type:'objective',id:result.id});
   send({objectiveEnd:result.message,reportId:result.id});
  }
 }catch(e){send({loopFinished:!!(msg.loopPreview||msg.loopStart),objectiveEnd:e instanceof Stop?e.message:'Check the HQ connection and installed branch.'})}
 finally{objectiveMode=false;nextProbe=0;if(!exiting)void loop()}
}
let verifying=false,handoffs=false,v3=null,cancelled=false;
const spent=new Set();
function disarm(batch){
 if(batch)enabled=[];
 if(v3)spent.add(v3.token);
 v3=null;cancelled=false;send({disarmed:true,...(batch?{paused:true}:{})});
}
async function verify(provider,id){
 if(!providers.includes(provider)||enabled.length||verifying||exiting){
  send({outcome:'Pause new sessions before checking'});return;
 }
 verifying=true;clearTimeout(timer);
 let outcome='Check incomplete. Inspect Agent coordination in HQ.';
 try{
  // A periodic connection poll can be in flight when the menu is clicked.
  while(running&&!exiting)await new Promise(resolve=>setTimeout(resolve,100));
  if(exiting||enabled.length)return;
  outcome=await checks.start(provider,id);
 }catch{outcome=checks.pending()?'Check interrupted. Reconnecting to confirm HQ status.':'Check failed. Confirm sign-in, disk space and branch.'}
 finally{
  verifying=false;send({outcome,checks:checks.last()});nextProbe=0;void loop();
 }
}
const tick=queue({file:join(homedir(),'Library/Application Support/Threadflo HQ/pending.json'),call:rpc,local:{...local,
 completed:remember,stop(job){if(job?.cancel)job.cancel();else local.stop()},disarm,batchOnly:()=>!!v3?.batch,armed:four=>!!v3&&!!four===!!v3.batch&&!exiting,cancelled:()=>cancelled,
 linked(brief,base,options){
  return local.linked(brief,base,{...options,policy:()=>({enabled,receipts:checks.last(),consent:handoffs&&!exiting,v3:exiting||cancelled?null:v3})});
 },
 work(brief,base){
 if(exiting||!enabled.includes(brief.provider))throw Error('Paused');
 return local.work(brief,base);
}}});
async function loop(){
 if(exiting||running||verifying||objectiveMode)return;
 running=true;
 let state,base='',delay=9000;
 try{
  try{base=local.revision().slice(0,10)}catch{}
  if(retries.pending){enabled=[];v3=null;send({objectiveEnd:retries.interrupted(),disarmed:true,paused:true})}
  if(objectives.pending){
   enabled=[];v3=null;
   const result=await objectives.recover();
   send({objectiveEnd:result.message,reportId:result.id,disarmed:true,paused:true});
  }
  if(checks.pending()){
   const outcome=await checks.recover();
   if(outcome)send({outcome,checks:checks.last()});
  }
  if(Date.now()>=nextProbe){
   ready=local.probe(enabled);
   nextProbe=Date.now()+300000;
  }
  const space=local.hasSpace();
  const available=Object.fromEntries(Object.entries(ready).filter(([k])=>enabled.includes(k)&&(!v3?.batch||k==='claude')&&base&&space));
  state=await tick(available);
  if(connected6&&state==='Connected · idle'&&!verifying&&!objectiveMode&&!exiting)await housekeeping();
  if(state.startsWith('V3 ·')||state.startsWith('V4 ·'))delay=3000;
  if(state==='Connected · idle'){
   if(!base)state='Check original branch';
   else if(!enabled.length){state='Connected · pickup paused';delay=connected6?20000:60000}
   else if(!space)state='Low disk space · pickup paused';
   else if(!Object.values(available).includes('ready'))state='No agent ready';
  }
 }catch(e){
  state=[401,403].includes(e.status)?'Sign in to HQ':'Disconnected · retrying';
  delay=20000;
 }finally{
  send({state,ready,base,checks:checks.last()});
  running=false;timer=setTimeout(loop,delay);
 }
}
function shutdown(){if(exiting)return;exiting=true;loops8.stop();desk7.stop();objectives.stop();retries.stop();local.stopAll();setTimeout(()=>process.exit(0),4500);clearTimeout(timer);running=true}
const lines=createInterface({input:process.stdin});
lines.on('line',line=>{
 const msg=JSON.parse(line);
 if(msg.n&&waiting?.n===msg.n)waiting.done(msg);
 else if(msg.objectiveStop){loops8.stop();desk7.stop();retries.stop();objectives.stop()}
 else if(msg.loopPreview||msg.loopStart||msg.deskPreview||msg.deskStart||msg.planPreview===true||msg.reviewPreview!==undefined||msg.reviewStart||msg.objectivePreview!==undefined||msg.objectiveStart){
  if(!objectiveMode)void handleObjective(msg);
 }
 else if(objectiveMode)return;
 else if(msg.verify)void verify(msg.verify,msg.id);
 else if(Array.isArray(msg.enabled)){
  connected6=msg.privateSync===true;operations7=msg.operations===true;handoffs=msg.handoffs===true;
  const arm=msg.v3;
  if(msg.cancelV3===true){cancelled=true;if(v3)spent.add(v3.token);v3=null;local.stopCycle()}
  else if(arm&&typeof arm.token==='string'&&/^[0-9a-f-]{36}$/i.test(arm.token)&&!spent.has(arm.token)&&[1,2,3].includes(arm.limit)){
   v3=arm.batch===true?{...arm,limit:Math.min(2,arm.limit)}:arm;cancelled=false;
  }else v3=null;
  enabled=msg.enabled.filter(p=>['codex','claude','cursor'].includes(p));
  nextProbe=0;clearTimeout(timer);void loop();
 }
});
lines.on('close',shutdown);
for(const signal of ['SIGTERM','SIGINT'])process.on(signal,shutdown);
process.stdout.on('error',shutdown);
