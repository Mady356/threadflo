import {parse,Stop} from './handoff.mjs';
import {request as reserved} from './checks.mjs';
import {randomUUID} from 'node:crypto';
import {readFileSync,writeFileSync,renameSync,rmSync} from 'node:fs';

const uuid=/^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/;
export function queue({file,call,local}){
 let pending=null,job=null;
 try{pending=JSON.parse(readFileSync(file,'utf8'))}catch(e){if(e.code!=='ENOENT')throw e}
 function save(next){
  if(next){
   const staging=file+'.'+randomUUID();
   writeFileSync(staging,JSON.stringify(next),{mode:0o600,flag:'wx'});
   renameSync(staging,file);
  }else rmSync(file,{force:true});
  pending=next;
 }
 function sync(){
  save({...pending,phase:job.phase,step:job.step,summary:job.summary,...(pending.v3?{snapshot:job.checkpoint}:{})});
 }
 function release(){
  if(pending?.v3)local.disarm?.(pending.v4);
  job=null;save(null);
 }
 function blocked(summary){save({...pending,phase:'blocked',summary})}
 return async function tick(ready){
  if(!pending){
   const {rows}=await call({op:'pickup'});
   const row=rows.find(r=>typeof r.id==='string'&&uuid.test(r.id)&&['claude','cursor','codex'].includes(r.provider)&&ready[r.provider]==='ready');
   if(!row)return 'Connected · idle';
   save({id:row.id,provider:row.provider,claim:randomUUID(),phase:'claiming',...(local.batchOnly?.()?{v3:true,v4:true}:{})});
  }
  const {id,claim,provider}=pending;
  try{
   let justStarted=false;
   if(pending.phase==='claiming'){
    const brief=await call({op:'claim',id,claim,provider});
    if(ready[provider]!=='ready'||brief?.id!==id||brief.provider!==provider||typeof brief.instructions!=='string'||!brief.instructions.trim()||Date.parse(brief.expires)<=Date.now()||!Number.isFinite(Date.parse(brief.expires))){
     blocked('The agent, session or expiry changed before launch. No work started.');
    }else if(brief.instructions.trim()===reserved){
     blocked('Reserved verification. Start it only from Verify in the Mac menu.');
    }else{
     try{
      const plan=parse(brief);
      if((pending.v4||local.batchOnly?.())&&!plan?.v4)throw new Stop('Only a V4 request can run with this allowance. No work started.');
      const base=local.revision();
      save({...pending,phase:'working',...(plan?{linked:true,base,component:brief.component}:{}),...(plan?.v3?{v3:true,v4:!!plan.v4,brief:{id:brief.id,component:brief.component,provider,expires:brief.expires,instructions:brief.instructions}}:{})});
      let prior;
      if(plan?.source){
       const result=await call({op:'records',component:brief.component,checkId:plan.source,dependency:true});
       prior=result.sessions.find(r=>r.id===plan.source);
      }
      job=plan?local.linked(brief,base,{plan,prior}):local.work(brief,base);
      justStarted=true;
     }catch(e){blocked(e instanceof Stop?e.message:'Could not start the isolated task or verify its dependency.')}
    }
   }
   if(['working','testing'].includes(pending.phase)){
    if(!job&&pending.v3&&pending.snapshot&&['review-ready','repair-ready','build-ready','batch-ready'].includes(pending.step)){
     const {brief,base,snapshot}=pending;
     if(local.cancelled?.())blocked((pending.v4?'V4':'V3')+' stopped on this Mac. No stage repeated.');
     else if(Date.parse(brief.expires)<=Date.now()||Date.now()>=snapshot.started+2700000)blocked((pending.v4?'V4':'V3')+' expired while recovering. No work repeated.');
     else if(!local.armed?.(pending.v4)){
      const ack=await call({op:'progress',id,claim,phase:pending.phase,summary:''});
      if(ack.id!==id||ack.phase!==pending.phase)throw Error('Unconfirmed recovery claim');
      return (pending.v4?'V4':'V3')+' · enable agents and re-arm to resume, or stop';
     }
     else{
      try{
       const plan=parse(brief);
       if(!plan?.v3||brief.id!==pending.id||brief.provider!==pending.provider)throw Error();
       job=local.linked(brief,base,{plan,resume:snapshot});
      }catch{blocked((pending.v4?'V4':'V3')+' checkpoint mismatch. Nothing was relaunched.')}
     }
    }
    if(!job&&pending.phase!=='blocked')blocked('Mac worker restarted. Inspect ~/Threadflo-HQ-sessions/'+id+' before retrying. Nothing was rerun.');
    else if(job) {
     if(pending.v3&&local.cancelled?.()){
      if(job.proc)local.stop(job);
      blocked((pending.v4?'V4':'V3')+' stopped by founder. Inspect the saved session folder.');
     }else{
      if(!pending.v4&&job.advance&&!job.ready&&!justStarted&&job.step!=='draft-ready')job.advance();
      if(job.phase!==pending.phase||job.step!==pending.step)sync();
     }
    }
   }
   const {phase,summary=''}=pending;
   const ack=await call({op:'progress',id,claim,phase,summary});
   if(ack.id!==id||(ack.state||ack.phase)!==phase)throw Error('Invalid reply');
   if(phase==='testing'&&(job?.step==='draft-ready'||(pending.v3&&job?.ready))){
    // The saved 'testing' state is a write-ahead barrier: no relaunch on restart.
    if(pending.v3){
     // A durable intent precedes each launch. A crash after this point is ambiguous,
     // so recovery must never automatically repeat this CLI invocation.
     save({...pending,step:'dispatch-intent'});
    }
    job.advance();
    sync();
   }
   if(['blocked','review'].includes(phase)){
    if(pending.linked){
     const rows=await call({op:'records',component:pending.component,checkId:id,dependency:true});
     const row=rows.sessions.find(r=>r.id===id);
     if(!row||row.provider!==provider||row.agent!=='mac'||row.result!==summary||!([phase,...(phase==='review'?['completed']:[])].includes(row.state))){
      const v=pending.v4?'V4':pending.v3?'V3':'V2';release();return v+' · readback mismatch. Check HQ';
     }
    }
    if(pending.v4&&pending.component&&pending.base)local.completed?.({type:'batch',id,component:pending.component,base:pending.base,ok:phase==='review'});
    release()
   }
   if(pending?.v3&&job?.label)return job.label;
   if(job?.step==='reviewing')return 'V2 · independent review';
   return provider+' · '+phase;
  }catch(e){
   if(e.status!==409)throw e;
   if(job?.proc)local.stop(job);
   release();
   return 'Claim closed or held elsewhere';
  }
 };
}
