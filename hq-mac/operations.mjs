// The website carries selections, never executable text. Rebuild the exact scope
// on this Mac. Only a short-lived native approval can enter execute().
import {randomUUID} from 'node:crypto';
import {existsSync,readFileSync,unlinkSync} from 'node:fs';
import {join} from 'node:path';
import {write,fingerprint,Stop} from './handoff.mjs';
import {valid,privateText} from './sync.mjs';
import {discover,capacity} from './discovery.mjs';
import {archive,assemble} from './release.mjs';
import {pullRequests} from './planner.mjs';
const requireOk=(test,message)=>{if(!test)throw new Stop(message)};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
export function assign(stats,available,count,allowCursor){
 const score=a=>a.builds>=3?(a.accepted+1)/(a.builds+2)-a.blocked/Math.max(1,a.starts):0.5;
 const builders=stats.filter(a=>['codex','claude'].includes(a.agent)&&available.includes(a.agent)).sort((a,b)=>score(b)-score(a));
 requireOk(builders.length>=1,'Verify an available builder on the Mac.');
 const others=allowCursor&&available.includes('cursor');
 requireOk(builders.length>=2||others,'An independent reviewer is unavailable. Verify the other account or choose Cursor review.');
 return Array.from({length:count},(_,i)=>{
  const builder=builders[i%builders.length].agent;
  const reviewer=others?'cursor':builders.find(b=>b.agent!==builder).agent;
  return {builder,reviewer};
 });
}
export function buildRequest(rows,base,mandate){
 const groups=new Map();
 // The founder's original text is sent as a separate, bounded field to both agents.
 // Only its digest enters the line-based V5 request and duplicate-work fingerprint.
 if(mandate!==undefined)requireOk(/^[a-f0-9]{64}$/.test(mandate)&&rows.length===1,'Invalid loop mandate.');
 for(const r of rows){
  requireOk(r&&!r.blocked&&r.check!=='static'&&!rows.some(y=>r.depends.includes(y.key)),'Scope is missing, blocked or dependent. Request a new scan.');
  if(!groups.has(r.component))groups.set(r.component,[]);
  groups.get(r.component).push(r);
 }
 const parts=[];
 for(const [component,group] of groups)for(const r of group){
  parts.push('Component: '+component+' [independent]\nFiles: '+r.path+'\nChecks: '+r.check+'\n'+r.reason+' Keep permissions, contracts, error priority and ordering. No new imports. Dispute unsafe work.');
 }
 const goal=mandate?'Follow the original loop prompt within this approved check only. Mandate '+mandate:'Improve measured performance within these isolated file scopes only.';
 return ['HQ V5: objective','Goal: '+goal,'Base: '+base,parts.join('\n---\n')].join('\n');
}
export function desk({dir,repo,root,call,local,receipts,objectives,remember,notify,now=Date.now,wait=sleep}){
 const journal=join(dir,'operations-pending.json'),cache=join(dir,'operations-scan.json');
 let ticket,stopped=false,lastPoll=0,announced='';
 const state=id=>call({op:'mac7State',id});
 const poll=()=>call({op:'mac7Poll',base:local.revision()});
 async function change(t,phase,message,values={}){
  const {entry}=await call({op:'mac7Step',id:t.id,version:t.entry.updated,change:{phase,message,lease:t.lease,...values}});
  requireOk(entry?.id===t.id&&entry.phase===phase&&entry.lease===t.lease,'HQ queue update was not confirmed.');
  t.entry=entry;
 }
 async function recover(){
  if(!existsSync(journal))return;
  const record=JSON.parse(readFileSync(journal,'utf8'));
  requireOk(valid(record.id)&&valid(record.lease),'Invalid queue recovery record.');
  const {entry}=await state(record.id);
  if(entry.phase==='queued'&&entry.updated===record.version&&record.result?.phase==='blocked'){
   await change({...record,entry},'blocked',record.result.message);
  }else if(entry.lease===record.lease&&['scheduled','running'].includes(entry.phase)){
   const t={...record,entry};
   if(record.result)await change(t,record.result.phase,record.result.message,record.result.data);
   else await change(t,'blocked','Interrupted. No automatic retry. Inspect saved work before requeueing.');
  }
  unlinkSync(journal);
 }
 async function scan(context,retain=[]){
  const base=local.revision(),prs=await pullRequests(call),receipt=receipts(),stats=archive(root,base);
  const data=discover({repo,root,base,prs,active:context.active,covered:context.covered,risks:context.risks,now:now(),retain});
  data.version='9.0.0';data.capacity=capacity(root);
  data.agents=stats.agents.map(a=>({...a,verified:receipt[a.agent]?.status==='Passed'}));
  data.drafts=stats.drafts.slice(0,50).map(({m,dir,...x})=>x);
  requireOk(local.revision()===base&&!privateText(JSON.stringify(data)),'Check scan scope or private metadata.');
  write(cache,data);
  const ack=await call({op:'mac7Publish',data,request:context.pending});
  requireOk(ack?.updated,'Scan unavailable in HQ.');
  return data;
 }
 async function house(){
  await recover();
  if(now()-lastPoll<15000)return;
  lastPoll=now();
  const ctx=await poll();
  if(ctx.pending||!ctx.scan||ctx.base!==local.revision()||now()-ctx.scan>1800000||!existsSync(cache)){
   requireOk(capacity(root).slots>0,'Scan paused for low resources.');
   const d=await scan(ctx);return 'HQ 9 · '+d.scanned+' sources checked · '+d.findings.filter(x=>!x.blocked).length+' eligible';
  }
  const pending=ctx.jobs.filter(x=>x.phase==='queued'&&x.job.base===local.revision()).map(x=>x.id).sort().join(',');
  if(pending!==announced){announced=pending;if(pending)return 'Work queue · check entries on your Mac'}
 }
 async function prepare(){
  stopped=false;ticket=null;await recover();
  const ctx=await poll(),base=local.revision();
  const list=ctx.jobs.filter(x=>x.phase==='queued'&&x.job.base===base).sort((a,b)=>a.due-b.due);
  let entry;
  for(const item of list){
   const s=await state(item.id);
   if(s.entry.phase==='queued'&&(!s.prerequisite||s.prerequisite==='review')){entry=s.entry;break}
  }
  requireOk(entry,'No eligible queue entry on this revision. Check prerequisites, stale items or cancelled work.');
  const q=entry.job;
  requireOk(valid(entry.id)&&q.keys.length>0&&q.keys.length<=4&&new Set(q.keys).size===q.keys.length&&q.base===base,'Invalid job selection.');
  const data=await scan(ctx);
  const release=q.kind!=='engineering',pool=release?(q.kind==='drafts'?data.drafts:data.refs):data.findings;
  const selected=q.keys.map(key=>pool.find(x=>(x.key||x.sha)===key));
  requireOk(selected.every(Boolean)&&['engineering','drafts','branches'].includes(q.kind),'Selection is stale. Cancel it and use the latest scan.');
  requireOk(data.capacity.slots>0,'Low memory or free disk space.');
  let offer;
  if(release){
   offer={release:true,token:randomUUID(),jobs:[],count:selected.length,preview:'Isolated '+q.kind+' candidate on '+base+'\n'+selected.map(r=>(r.path||r.name)+' · '+(r.key||r.sha)).join('\n')+'\nNo CLI starts, branch changes, database writes or deployment.'};
  }else{
   const text=buildRequest(selected,base);
   const names=data.agents.filter(a=>a.verified&&(q.cursor||a.agent!=='cursor')).map(x=>x.agent);
   const ready=local.probe(names);
   const routing=assign(data.agents,names.filter(x=>ready[x]==='ready'),selected.length,q.cursor);
   offer=await objectives.prepare(text,undefined,routing);
   offer.preview='Scheduled no earlier than '+new Date(entry.due).toLocaleString()+'. A restart requires new approval.\n'+selected.map(x=>x.path+' · '+x.baseline).join('\n')+'\n'+offer.preview;
  }
  ticket={token:offer.token,id:entry.id,entry,lease:randomUUID(),deadline:now()+300000,release};
  return offer;
 }
 async function execute(token,repairs){
  const t=ticket;ticket=null;
  requireOk(t&&t.token===token&&!stopped&&t.deadline>now()&&typeof repairs==='boolean','Preview changed or expired.');
  const q=t.entry.job;
  requireOk(t.entry.due<=now()+8*3600000+5000&&q.base===local.revision(),'Check scheduled time and revision.');
  const check=()=>requireOk(!stopped&&q.base===local.revision()&&capacity(root).slots>0,'Cancelled, revision changed or insufficient resources.');
  const save=result=>write(journal,{id:t.id,lease:t.lease,version:t.entry.updated,result});
  check();save();
  let result;
  try{
   const due=t.entry.due;
   if(due>now()){
    objectives.defer(token,due+300000);
    await change(t,'scheduled','Mac approved. Waiting for scheduled start.');
    while(now()<due){
     notify('Scheduled · '+new Date(due).toLocaleTimeString());
     await wait(Math.min(15000,due-now()));check();
     const s=await state(t.id);requireOk(s.entry.phase==='scheduled'&&s.entry.lease===t.lease,'Schedule cancelled.');
    }
    requireOk(now()<=due+300000,'Start window expired. Request a new review.');
   }
   check();
   if(!t.release){
    const data=await scan(await poll());
    requireOk(q.keys.every(k=>data.findings.some(x=>x.key===k&&!x.blocked&&!x.depends.some(key=>q.keys.includes(key)))),'Work changed since preview. Check new drafts and pull requests.');
   }
   check();await change(t,'running',t.release?'Replaying the selected revisions locally.':'Approved scope reserved. Checking agents.');
   if(t.release){
    const m=assemble({repo,root,base:q.base,id:t.id,keys:q.keys,kind:q.kind,revision:local.revision});
    result={phase:'review',message:m.detail,data:{tree:m.tree,cases:m.cases,files:m.files,artifact:m.sha256}};
   }else{
    let count=-1;
    const r=await objectives.start(token,repairs,{slots:()=>capacity(root).slots,heartbeat:async s=>{
     check();const starts=s.runs.reduce((n,x)=>n+x.ledger.length,0);
     if(starts!==count){await change(t,'running',starts+' of '+s.cap+' starts reserved.',{starts,run:s.id});count=starts}
    }});
    remember({id:r.id,type:'objective'});
    result={phase:r.complete?'review':'blocked',message:r.complete?'Combined replay passed. Founder review required.':'Stopped. Open the objective report to check saved work.',data:{run:r.id,cases:r.cases,starts:r.starts,...(r.tree?{tree:r.tree}:{})}};
   }
  }catch(e){
   result={phase:'blocked',message:e instanceof Stop&&!privateText(e.message)?e.message.replace(/[\r\n]/g,' ').slice(0,350):'Check local evidence and HQ connectivity. No automatic retry.',data:{}};
  }
  save(result);
  await recover();
  lastPoll=0;if(existsSync(cache))unlinkSync(cache);
  return result.message;
 }
 return {prepare,execute,house,scan,poll,stop(){stopped=true;ticket=null}};
}
