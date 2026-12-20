import {usageReport} from './usage.mjs';
// A fresh local approval can continue saved drafts. It never reopens the HQ claim.
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {existsSync,readFileSync,writeFileSync,unlinkSync} from 'node:fs';
import {batch} from './batch.mjs';
import {fingerprint,write,Stop} from './handoff.mjs';
import {must} from './review.mjs';
import {combined} from './objective.mjs';
const delay=()=>new Promise(r=>setTimeout(r,150));
export function describePlan(plan){
 const cap=plan.items.reduce((n,x)=>n+(x.answer?4:5),0);
 return {continuation:true,count:plan.items.length,cap,preview:[
  'Original session '+plan.id,'Commit '+plan.base,
  'Up to '+cap+' CLI starts. Up to two corrections per task. Outstanding reviews take priority when sharing an account.',
  ...plan.items.flatMap(x=>['','Task '+x.task+' · '+x.m.builder+' → '+x.provider+' · '+x.checks.mode,
   x.m.files.join(', '),x.m.sha256,x.answer?'Saved fix request · '+x.answer.summary:'Awaiting initial review',
   ...(x.answer?.findings||[]).map(f=>f.file+' line '+f.line+' · '+f.issue+' → '+f.fix),x.m.requested])
 ].join('\n')};
}
export async function continueDrafts({root,dir,repo,local,receipts,notify,now,lock,plan,inspect,token,stopped,setJob}){
 const {base,id,items}=plan,runId=randomUUID(),folder=join(root,runId),deadline=now()+2700000;
 const verify=()=>{
  must(!stopped(),'Stopped by founder.');
  must(!['pending.json','verification-pending.json','objective-pending.json'].some(x=>existsSync(join(dir,x))),'Another job is pending.');
  must(now()<deadline&&local.hasSpace()&&local.revision()===base,'Check the original commit, disk space and time limit.');
  must(fingerprint(inspect(root,dir,id,base,true))===fingerprint(plan),'Saved drafts or reviews changed. Preview again.');
 };
 verify();
 const tasks=items.map(x=>({v3:true,v4:true,files:x.m.files,checks:x.checks,builder:x.m.builder,reviewer:x.provider,task:x.m.requested}));
 const enabled=[...new Set(tasks.flatMap(t=>[t.builder,t.reviewer]))];
 for(const p of enabled)must(receipts()[p]?.status==='Passed','Verify '+p+' before continuing.');
 const policy=()=>({enabled,receipts:receipts(),v3:{batch:true,token,limit:2,tasks:tasks.length,cursor:enabled.includes('cursor')}});
 const brief={id:runId,component:items[0].m.component,provider:'claude',expires:new Date(deadline).toISOString()};
 const marker=join(dir,'continued-'+id+'.json');
 must(!existsSync(marker),'This session already has a continuation. Inspect its saved report.');
 writeFileSync(lock,JSON.stringify({runId,continuation:true}),{flag:'wx',mode:0o600});
 let job,reason='',replay;
 try{
  // Create no permanent receipt until the pinned tasks can actually be prepared.
  job=batch({root,repo,brief,base,policy,deadline,now,revision:local.revision,preflight:local.preflight,
   plan:{tasks,v3:true,v4:true,investigate:false},seeds:items,stop:j=>local.stop(j),
   launch:(...args)=>{verify();return local.work(...args)}});
  setJob(job);

  write(join(folder,'origin.json'),{id,base,runId,tasks:items.map(x=>({task:x.task,sha256:x.m.sha256,prior:x.answer?.verdict}))});
  write(join(dir,'last-review.json'),{id:runId,continuation:true});
  const failed=job.checkpoint.children.find(c=>c.phase==='blocked'&&!c.snapshot.isolated);
  if(failed)throw new Stop(failed.summary.split('\n')[1]);
  writeFileSync(marker,JSON.stringify({runId,id}),{flag:'wx',mode:0o600});
  while(job.ready){
   verify();job.advance();notify('V5.1 · '+job.label.replace(/^V4 · /,''));
   if(job.ready)await delay();
  }
  verify();
  if(job.phase==='review'){
   const drafts=job.checkpoint.children.map((c,i)=>{
    const row=c.snapshot.rounds.at(-1),source=join(folder,'task-'+(i+1),'round-'+row.number);
    const m=JSON.parse(readFileSync(join(source,'draft.json'),'utf8'));
    must(row.verdict==='pass'&&row.review.sha256===m.sha256&&row.tests.ok&&fingerprint(m)===row.digest,'Invalid final review.');
    return {dir:source,m,t:tasks[i]};
   });
   replay=combined(repo,folder,base,drafts);
   verify();write(join(folder,'combined.json'),replay);
  }
 }catch(e){
  job?.cancel();
  if(!job)throw e;
  reason=e instanceof Stop?e.message:'Could not verify the local continuation.';
 }finally{
  setJob(null);
  try{
   if(job){
    const s=job.checkpoint;
    const lines=['Threadflo HQ 5.1 · '+(reason||!replay?'Needs attention':'Ready for founder review'),
     'Original session '+id,'Local continuation '+runId,'Commit '+base,
     'Original drafts and HQ status unchanged. No approval, merge or deployment.',
     s.ledger.length+'/'+s.max+' launches.',usageReport(s.ledger),reason];
    for(const [i,c] of s.children.entries()){
     lines.push('','Original task '+items[i].task+' · '+tasks[i].builder+' → '+tasks[i].reviewer+' · '+c.phase,tasks[i].files.join(', '));
     for(const r of c.snapshot.rounds)lines.push('Round '+r.number+' · '+r.sha256+' · '+(r.verdict||'unreviewed'),r.tests?.detail||'Checks incomplete',r.review?.summary||'');
     if(c.phase==='blocked')lines.push(c.summary.split('\n')[1]);
     if(c.phase==='review')lines.push('Draft in task-'+(i+1)+'/round-'+c.snapshot.rounds.at(-1).number+'/draft.patch');
    }
    lines.push('',replay?'Combined replay passed · '+replay.cases+' cases · '+replay.staticOnly+' static only. Application integration untested.':'No complete combined result. Inspect each task separately.');
    writeFileSync(join(folder,'Report.txt'),lines.join('\n'),{mode:0o600,flag:'wx'});
   }
  }finally{unlinkSync(lock)}
 }
 return {id:runId,message:(reason||!replay?'Some work needs attention.':'Drafts ready for founder review.')+' Open latest saved-batch report. Original session unchanged.'};
}
