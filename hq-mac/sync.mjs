// No model prompts, credentials, paths outside the repository, or command logs.
import {readFileSync,existsSync,realpathSync,lstatSync,readdirSync,unlinkSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {sensitive,write,fingerprint,Stop} from './handoff.mjs';
import {total} from './batch.mjs';
import {openDocument} from './review.mjs';
import {overlap} from './objective.mjs';
export const valid=x=>typeof x==='string'&&/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x);
const check=x=>{if(!x)throw new Stop('Local evidence changed or incomplete. Inspect saved files.')};
const digest=p=>createHash('sha256').update(p).digest('hex');
function safe(root,path){
 const f=resolve(path),s=lstatSync(f);
 check(f.startsWith(resolve(root)+'/')&&s.isFile()&&s.size<5000000&&realpathSync(f)===join(realpathSync(root),f.slice(resolve(root).length+1)));
 return readFileSync(f,'utf8')
}
const read=(root,p)=>JSON.parse(safe(root,p));
export const privateText=t=>sensitive(t)||/Bearer\s+[\w.-]{12,}|github_pat_|\/Users\/|[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}|\b(?:sk-|gh[pousr]_|AKIA)[\w-]{15,}/i.test(t);
function summary(s){
 if(!s||privateText(s))return {};
 const t=s.replace(/[\x00-\x1f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g,' ').trim().slice(0,400);
 return t?{summary:t}:{};
}
function record(meta,ledger,rounds,ok,cases=0,staticOnly=0){
 const u=total(ledger),elapsed=Math.max(0,...ledger.map(l=>(l.exited||l.finished||l.started||0)-meta.started));
 const timeline=ledger.map(l=>({provider:l.provider,task:l.task,role:l.role||'review',start:Math.max(0,(l.spawned||l.started)-meta.started),...((l.exited||l.finished)?{duration:Math.max(0,(l.exited||l.finished)-(l.spawned||l.started))}:{}),...([l.usage?.input,l.usage?.output].every(n=>Number.isSafeInteger(n)&&n>=0)?{input:l.usage.input,output:l.usage.output}:{}),...(Number.isFinite(l.usage?.usd)?{usd:l.usage.usd}:{})}));
 return {...meta,timeline,state:ok&&rounds.length&&rounds.every(r=>r.tests==='passed'&&(r.verdict==='pass'||r.open>0))?'review':'attention',cases,staticOnly,launches:ledger.length,usd:u.knownUSD,unknown:u.missingUSD,overlap:overlap(ledger),elapsed,rounds}
}
export function bundle(root,ref,include=true){
 const {id,type}=ref;check(valid(id));
 const get=(...p)=>read(root,join(root,...p));
 if(type==='review'){
  const a=get('review-'+id,'review-run.json');check(a.runId===id&&valid(a.session)&&a.finished);
  const original=get(a.session,'task-1','round-0','draft.json');
  const rounds=a.tasks.map(t=>{
   const m=get(a.session,'task-'+t.task,'round-'+t.round,'draft.json');check(m.sha256===t.sha256&&m.base===a.base);
   return {task:t.task,round:t.round,files:m.files,builder:m.builder,reviewer:t.provider,verdict:['fix','pass','escalate'].includes(t.verdict)?t.verdict:'incomplete',tests:'unknown',sha256:t.sha256,...summary(t.summary)}
  });
  return [record({id,component:original.component,session:a.session,base:a.base,type,started:a.started},a.tasks.filter(t=>t.started),rounds,false,0,rounds.length)]
 }
 let groups;
 if(type==='objective'){
  const a=get('objective-'+id,'objective.json');
  check(a.id===id&&a.status!=='Running');
  groups=a.runs.filter(r=>r.confirmed).map(r=>({folder:r.id,session:r.id,component:r.component,base:a.plan.base,ok:r.phase==='review',replay:a.combined,planId:a.planId}))
 }else if(type==='continuation'){
  const origin=get(id,'origin.json');check(origin.runId===id&&valid(origin.id));
  const report=safe(root,join(root,id,'Report.txt'));
  const ok=report.split('\n')[0].endsWith('Ready for founder review');
  groups=[{folder:id,session:origin.id,component:get(id,'task-1','round-0','draft.json').component,base:origin.base,ok,replay:ok?get(id,'combined.json'):null}]
 }else {check(type==='batch');groups=[{...ref,folder:id,session:id}]}
 return groups.map(({folder,session,component,base,ok,replay,planId})=>{
  check(valid(folder)&&valid(session));
  const s=get(folder,'v4.json'),rounds=[];
  let cases=0,staticOnly=0,space=350000;
  for(const [i,c] of s.children.entries()){
   const row=c.snapshot.rounds.at(-1);if(!row)continue;
   const path=join(root,folder,'task-'+(i+1),'round-'+row.number);
   const m=read(root,join(path,'draft.json')),patch=safe(root,join(path,'draft.patch'));
   check(m.id===folder&&m.component===component&&m.base===base&&m.sha256===row.sha256&&row.digest===fingerprint(m)&&digest(patch)===m.sha256);
   const reviewer=m.builder==='claude'?'codex':'claude';
   const observed=s.ledger.findLast(x=>x.task===i+1&&x.role==='review')?.provider;
   const tests=row.tests?.ok?'passed':row.tests?'failed':'unknown',verdict=row.verdict||'incomplete';
   const open=openDocument(c.snapshot,row,m.files,row.checks)?row.review.findings.length:0;
   const pass=c.phase==='review'&&tests==='passed'&&(verdict==='pass'||open>0)&&row.review?.sha256===m.sha256;
   if(ok)check(pass&&observed&&observed!==m.builder);
   if(pass&&ok&&replay){const entry=replay.results.find(x=>x.sha256===m.sha256);check(entry);cases+=entry.count;if(!entry.count)staticOnly++}
   else if(pass){cases+=row.tests.count||0;if(!row.tests.count)staticOnly++}
   const r={task:i+1,round:row.number,files:m.files,builder:m.builder,reviewer:observed||reviewer,verdict,tests,sha256:m.sha256,...(open?{open}:{}),...summary(row.review?.summary)};
   const receipt=replay?.results?.find(x=>x.sha256===m.sha256)||row.tests;
   if(receipt?.metric)r.measurement={...receipt.metric,cases:receipt.count};
   if(row.tests?.detail&&!privateText(row.tests.detail))r.checkDetail=row.tests.detail.replace(/[\x00-\x1f]/g,' ').trim().slice(0,480);
   r.prior=c.snapshot.rounds.slice(0,-1).map(x=>({round:x.number,sha256:x.sha256,verdict:x.verdict||'incomplete',...summary(x.review?.summary)}));
   if(include&&pass&&r.reviewer!==m.builder&&patch.length<=196608&&patch.length<=space&&!privateText(patch)&&!m.files.some(f=>/(?:^|\/)(?:\.env|credentials|secrets?)|\.(?:pem|key|p12)$/i.test(f))){r.patch=patch;space-=patch.length}
   rounds.push(r)
  }
  return record({id,type,session,component,base,started:s.started,...(planId?{planId}:{})},s.ledger,rounds,ok&&rounds.length===s.children.length,cases,staticOnly)
 })
}
export function outbox({root,dir,call}){
 const name=(id,prefix='send')=>join(dir,'hq6-'+prefix+'-'+id+'.json');
 function add(ref){
  if(!valid(ref.id)||existsSync(name(ref.id,'done'))||existsSync(name(ref.id)))return;
  write(name(ref.id),ref)
 }
 function discover(){
  for(const [p,t] of [['last-objective.json','objective'],['last-review.json','review']]){
   if(!existsSync(join(dir,p)))continue;
   const ref=read(dir,join(dir,p));add({id:ref.id,type:ref.continuation?'continuation':t})
  }
 }
 async function flush(){
  let failed=0,sent=0;
  for(const f of readdirSync(dir).filter(f=>/^hq6-send-[a-f0-9-]{36}\.json$/.test(f)).slice(0,8)){
   const file=join(dir,f);
   try{
    const ref=read(dir,file);check(file===name(ref.id));
    if(!existsSync(name(ref.id,'done'))){
     const rows=bundle(root,ref);
     for(const data of rows){
      const {id,component}=data;
      let ack;
      try{ack=await call({op:'macSync',component,id,data})}
      catch(error){
       // An earlier 6.0 upload may have succeeded just before a lost acknowledgement.
       if(error.status!==409)throw error;
       const {run}=await call({op:'macRead',component,id});
       const {updated,...old}=run;
       const legacy=structuredClone(data);
       for(const e of legacy.timeline){delete e.input;delete e.output}
       for(const r of legacy.rounds){check(!r.measurement);delete r.checkDetail}
       check(updated&&isDeepStrictEqual(old,legacy));
       continue
      }
      check(ack.id===id);
      const {run}=await call({op:'macRead',component,id});const {updated,...rest}=run;
      check(updated===ack.updated&&isDeepStrictEqual(data,rest));
     }
     write(name(ref.id,'done'),{id:ref.id,confirmed:Date.now(),components:rows.map(x=>x.component)});sent+=rows.length;
    }
    unlinkSync(file)
   }catch{failed++}
  }
  return {sent,failed}
 }
 return {add,discover,flush}
}
