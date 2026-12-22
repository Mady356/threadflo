// A local stand-in for the session ledger of the retired HQ site. Verification
// and V5 objectives keep their claim, progress and readback steps, answered from
// one private file on this Mac. Nothing here reaches the network, starts an
// agent, or turns stored text into work: it only records and echoes sessions the
// founder already approved on this Mac.
import {randomUUID} from 'node:crypto';
import {readFileSync,writeFileSync,renameSync} from 'node:fs';
const uuid=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const name=/^[a-z0-9_.-]+:[a-z0-9_.:-]+$/;
const day=86400000;
const refuse=status=>Object.assign(Error('Unavailable'),{status});
// Component lines as objective.mjs reads them. Used to name the components of a
// plan the founder is about to review, since the Living Map is no longer asked.
export function components(text){
 return [...new Set(String(text).split(/\r?\n/).map(l=>l.match(/^Component: ([a-z0-9_.-]+:[a-z0-9_.:-]+)(?: \[independent\])?$/)?.[1]).filter(Boolean))];
}
export function ledger({file,now=Date.now}){
 let rows=[],known=[];
 try{rows=JSON.parse(readFileSync(file,'utf8'))}catch(e){if(e.code!=='ENOENT')throw e}
 if(!Array.isArray(rows))rows=[];
 function save(){
  rows=rows.slice(-200);
  const tmp=file+'.'+randomUUID();
  writeFileSync(tmp,JSON.stringify(rows),{flag:'wx',mode:0o600});renameSync(tmp,file);
 }
 // An assignment left open by a crash must not block its component for ever.
 function expire(){for(const r of rows)if(r.state==='assigned'&&r.phase!=='expired'&&now()-r.created>day)r.phase='expired'}
 const find=id=>rows.find(r=>r.id===id);
 async function call(b){
  expire();
  if(b.op==='pickup')return {rows:[]};
  if(b.op==='ratings')return known.map(component=>({component,name:component}));
  if(b.op==='records'){
   if(typeof b.component!=='string'||!name.test(b.component))throw refuse(403);
   if(b.objectiveCheck)return {sessions:rows.filter(r=>r.component===b.component).map(({state,phase})=>({state,phase}))};
   if(!uuid.test(b.checkId))throw refuse(403);
   return {sessions:rows.filter(r=>r.id===b.checkId&&r.component===b.component).map(({id,state,agent,phase,provider,result,request})=>({id,state,agent,phase,provider,result,request}))};
  }
  if(!uuid.test(b.id))throw refuse(403);
  if(b.op==='brief'){
   if(find(b.id)||!name.test(b.component)||typeof b.request!=='string'||!['claude','codex','cursor','gemini','local','cloud'].includes(b.provider))throw refuse(409);
   rows.push({id:b.id,component:b.component,provider:b.provider,request:b.request,state:'assigned',phase:'queued',created:now()});save();
   return {id:b.id,provider:b.provider};
  }
  const r=find(b.id);
  if(!r||!uuid.test(b.claim))throw refuse(409);
  if(b.op==='claim'){
   if(r.state!=='assigned'||r.phase==='expired'||r.provider!==b.provider||(r.claim&&r.claim!==b.claim))throw refuse(409);
   Object.assign(r,{agent:'mac',claim:b.claim,phase:r.phase==='queued'?'working':r.phase});save();
   return {id:r.id,provider:r.provider,component:r.component,instructions:r.request,expires:new Date(r.created+day).toISOString()};
  }
  if(b.op==='progress'){
   if(r.claim!==b.claim||r.state!=='assigned'&&(r.state!==b.phase||r.result!==b.summary))throw refuse(409);
   if(!['working','testing','review','blocked'].includes(b.phase))throw refuse(403);
   r.phase=b.phase;
   if(['review','blocked'].includes(b.phase))Object.assign(r,{state:b.phase,result:b.summary});
   save();
   return ['review','blocked'].includes(b.phase)?{id:r.id,phase:b.phase,state:b.phase}:{id:r.id,phase:b.phase};
  }
  throw refuse(403);
 }
 return {call,expect(list){known=[...new Set(list)].filter(c=>typeof c==='string'&&name.test(c)).slice(0,8)}};
}
