// Approval lives only in this process. Neither a web request nor an old journal can launch work.
import {randomUUID} from 'node:crypto';
import {existsSync,readFileSync,unlinkSync} from 'node:fs';
import {join} from 'node:path';
import {Stop,write,fingerprint} from './handoff.mjs';
import {valid,privateText} from './sync.mjs';
import {capacity,scope,git} from './discovery.mjs';
import {buildRequest,assign} from './operations.mjs';
import {archive,assemble} from './release.mjs';
import {total} from './batch.mjs';
import {promote,previewImage} from './promote.mjs';
import {intentOK,policyHash,pinScope,previewIntent,selectStep,verifiedReceipt,disposition} from './loop-intent.mjs';
const must=(ok,msg)=>{if(!ok)throw new Stop(msg)};
const ids=['module:inventory','module:sales','module:purchase','module:bridge','technology:agents'];
const int=(n,min,max)=>Number.isSafeInteger(n)&&n>=min&&n<=max;
export function policyOK(p,base){
 return p?.base===base&&/^[0-9a-f]{40}$/.test(base)&&Array.isArray(p.components)&&p.components.length>0&&p.components.length<=5&&p.components.every(x=>ids.includes(x))&&new Set(p.components).size===p.components.length&&(p.replay===undefined?int(p.starts,2,24):p.starts===0&&!p.repairs&&Array.isArray(p.replay)&&p.replay.length===p.tasks&&new Set(p.replay).size===p.tasks&&p.replay.every(k=>/^[0-9a-f]{64}$/.test(k)))&&int(p.minutes,10,480)&&int(p.tasks,1,4)&&typeof p.repairs==='boolean'&&['draft','merge','preview'].includes(p.mode)&&(p.intent===undefined||intentOK(p));
}
export function allowed(r,p){
 return p.components.includes(r.component)&&scope(r.path)===r.component&&/^lib\/[a-zA-Z0-9_/-]+\.ts$/.test(r.path)&&
 !/auth|secret|billing|permission|account|payment|password|token|webhook|bank|tax|migration|security|credential|deployment|crypto|refund|settlement/i.test(r.path)&&
 ['array-reads','inventory-sale','gallery','sales-liked','tally'].includes(r.check);
}
export function allowance(p,used){
 const left=p.starts-used;
 return left<2?null:p.repairs?Math.min(2,Math.floor((left-2)/2)):0;
}
const describe=e=>e instanceof Stop&&!privateText(e.message)?e.message.replace(/[\x00-\x1f]/g,' ').slice(0,220):'Connection or check failed. Reconnect and inspect saved work.';
export function autopilot({dir,root,repo,local,call,desk,objectives,remember,authorize,notice,now=Date.now}){
 const journal=join(dir,'loop-active.json');
 let notified, ticket,halt=false,busy=false;
 const read=async()=>{const x=await call({op:'mac7LoopRead',protocol:9});must(Math.abs(x.now-now())<60000,'Synchronize the Mac clock.');return x.loop};
 async function step(t,phase,message,extra={}){
  const {loop}=await call({op:'mac7LoopStep',protocol:9,id:t.id,version:t.version,change:{phase,lease:t.lease,message,used:t.used,done:t.keys.length,cases:t.cases,known:t.known,unknown:t.unknown,...extra}});
  must(loop?.id===t.id&&loop.lease===t.lease&&loop.phase===phase&&loop.used===t.used&&policyHash(loop.policy)===t.hash,'Approval changed. Review Operations.');
  t.version=loop.updated;write(journal,t);
 }
 async function recover(){
  if(busy||!existsSync(journal))return;
  const t=JSON.parse(readFileSync(journal,'utf8')),a=await read();
  if(a?.id===t.id&&a.lease===t.lease&&['watching','running','checking'].includes(a.phase)){
   t.version=a.updated;
   const reason='Mac interrupted. Inspect local receipts before proposing a new loop.';
   await step(t,'blocked',reason,a.policy.intent?{insight:{kind:'outcome',outcome:'blocked',reason}}:{});
   notice('Loop interrupted. Open Loops to review remaining work.');
  }
  unlinkSync(journal);
 }
 const clean=()=>!git(repo,['status','--porcelain','--untracked-files=no']).trim();
 async function prepare(){
  ticket=null;halt=false;await recover();
  const a=await read(),base=local.revision();
  must(a?.phase==='pending'&&valid(a.id)&&policyOK(a.policy,base)&&clean(),'Save a new loop for this clean revision in Operations → Loops.');
  const p=structuredClone(a.policy);
  must(p.replay||p.intent,'Withdraw the previous proposal, refresh the Mac scan and select a goal and first check.');
  const ctx=await desk.poll(),s=await desk.scan(ctx,p.intent?.scope);
  must(s.base===base&&local.revision()===base,'The revision changed. Request a fresh scan.');
  must(s.prs!==null&&!ctx.jobs.length&&s.capacity.slots,'Connect GitHub, clear the work queue and check resources.');
  if(!p.replay){const names=['codex','claude'],probes=local.probe(names);
  must(names.every(n=>probes[n]==='ready'&&s.agents.some(x=>x.agent===n&&x.verified)),'Verify both subscription accounts in the Mac menu.')}
  // A replay is tied to patch hashes. A new build is tied to the founder's selected finding keys.
  const supported=s.findings.filter(r=>allowed(r,p));
  const saved=(p.replay||[]).map(k=>s.drafts.find(d=>d.key===k));
  must(saved.every(d=>d&&d.previous>0&&supported.some(r=>r.path===d.path&&r.check===d.mode))&&new Set(saved.map(d=>d.path)).size===saved.length,'Saved drafts changed or are out of scope. Review Releases.');
  const pinned=p.intent?pinScope(p,supported):[];
  const paths=saved.length?saved.map(d=>d.path+' | '+d.mode):pinned.map(r=>r.path+' | '+r.check);
  must(paths.length,'No supported file in scope. Review Opportunities or change scope.');
  const image=p.mode==='preview'?previewImage(repo,base):null;
  const token=randomUUID(),hash=policyHash(p);
  ticket={id:a.id,token,version:a.updated,hash,p,paths:[...paths],pinned,image,saved,expires:now()+300000};
  const summary=[
   'Revision '+base,'Scope · '+p.components.join(', '),
   'At most '+p.starts+' agent starts, '+p.tasks+' completed tasks, '+p.minutes+' minutes.',
   ...(saved.length?[
    'Replay only. No agent starts. Verify each patch digest below.',
    ...saved.map((d,n)=>paths[n]+' · SHA-256 '+d.key)
   ]:[
    ...previewIntent(p.intent,pinned),
    p.repairs?'Up to two corrections per task within the same budget.':'Corrections off.',
    'Claude Code and Codex build and review independently. Each may read the committed checkout. Only one listed file can change per task.',
    'Stops on overlap, failed verification, timeout or restart.'
   ]),
   'After checks · '+({draft:'Save a combined local patch only',merge:'Combine into a new local hq/prepilot branch',preview:'Create a local hq/prepilot branch and run an isolated Docker preview on this Mac, image '+image})[p.mode]+'. No push or live deployment.'
  ].join('\n');
  return {token,preview:summary,loop:true,replay:!!saved.length,count:1,jobs:[],paths};
 }
 async function start(token){
  const offer=ticket;ticket=null;
  must(!busy&&!halt&&offer&&offer.token===token&&offer.expires>now(),'Approval expired. Review the loop again.');
  const {p,id,hash,paths,image,pinned}=offer;
  const t={id,hash,version:offer.version,lease:randomUUID(),used:0,keys:[],known:0,unknown:0,cases:0,attempted:[],expires:now()+p.minutes*60000};
  const running=()=>must(!halt&&now()<t.expires&&local.revision()===p.base&&capacity(root).slots>0,'Stopped, expired, low resources or changed revision. Check saved work.');
  const remote=async()=>{
   running();const a=await read();
   must(a?.id===id&&a.lease===t.lease&&a.updated===t.version&&a.deadline>now()&&policyHash(a.policy)===hash&&['running','watching','checking'].includes(a.phase),'Approval stopped or changed.');
   running();
  };
  let end,extension,prior,source;
  busy=true;let timer;
  try{
   running();must(clean(),'Checkout changed.');
   write(journal,t);
   await step(t,'watching','Approved. Checking the current revision.');
   timer=setTimeout(()=>{halt=true;objectives.stop()},Math.max(0,t.expires-now()));
   if(offer.saved.length){
    await remote();
    t.attempted=offer.saved.map(d=>d.path);t.keys=p.replay;
    await step(t,'checking','Replaying independently reviewed drafts. No agent starts.');
   }
   while(p.intent&&!end){
    await remote();
    const ctx=await desk.poll(),s=await desk.scan(ctx,p.intent.scope);
    must(s.base===p.base&&s.prs!==null&&!ctx.jobs.length&&clean(),'Scan changed, GitHub unavailable or queue occupied. Review Operations.');
    const supported=s.findings.filter(x=>allowed(x,p));
    const {item,choices}=selectStep(p,pinned,supported,t.attempted,extension?.target??p.intent.first);
    must(paths.includes(item.path+' | '+item.check)&&allowance(p,t.used)!==null&&t.keys.length<p.tasks,
      'The next check exceeds the approved files or budget.');
    if(extension)await step(t,'checking','The review found a relevant extension within the approved scope.',{path:source,insight:extension});
    const loop={intent:structuredClone(p.intent),current:item.key,choices:structuredClone(choices),...(prior?{prior}:{})};
    const route=assign(s.agents,['claude','codex'].filter(n=>s.agents.some(a=>a.agent===n&&a.verified)),1,false);
    const plan=await objectives.prepare(buildRequest([item],p.base,fingerprint([hash,item.key])),undefined,route);
    must(plan.count===1&&plan.jobs.length===1&&plan.jobs[0].component===item.component,'Unexpected task scope.');
    const job=plan.jobs[0],maxRepairs=allowance(p,t.used),before=t.used;
    await remote();
    authorize({grant:token,token:plan.token,job,path:item.path,check:item.check});
    t.attempted.push(item.path);write(journal,t);
    await step(t,'running','Building and independently reviewing '+item.path,{path:item.path});
    let last=now(),lastCount=t.used;
    const run=await objectives.start(plan.token,maxRepairs>0,{loop,maxRepairs,deadline:t.expires,slots:()=>1,
     onReserve:entry=>{
      running();must(t.used<p.starts&&t.used-before<2+maxRepairs*2&&['claude','codex'].includes(entry.provider),'Start budget exhausted.');
      t.used++;t.unknown++;write(journal,t);
     },
     heartbeat:async s=>{
      running();
      if(lastCount!==t.used||now()-last>=12000){await step(t,'running','Agent work in progress. '+t.used+' of '+p.starts+' starts reserved.',{run:s.id,path:item.path});last=now();lastCount=t.used}
      else await remote();
     }
    });
    remember({id:run.id,type:'objective'});
    await remote();
    const saved=JSON.parse(readFileSync(join(root,'objective-'+run.id,'objective.json'),'utf8'));
    const ledger=saved.runs.flatMap(x=>x.ledger),usage=total(ledger);
    must(ledger.length===t.used-before&&run.starts===ledger.length,'Launch receipts disagree. Inspect the local report.');
    t.known+=usage.knownUSD;t.unknown+=usage.missingUSD-ledger.length;
    must(run.complete&&run.cases>0&&run.tree&&run.starts>=2,'Checks or independent review stopped. Open the last objective report on the Mac.');
    const draft=archive(root,p.base).drafts.find(d=>d.session===job.id&&d.path===item.path&&d.mode===item.check);
    must(draft&&draft.previous>0&&draft.builder!==draft.reviewer,'Missing verified draft. Inspect the local report.');
    const {insights,proof}=verifiedReceipt(run,saved,draft,item,choices);
    t.keys.push(draft.key);t.cases+=run.cases;write(journal,t);
    const choice=disposition(run.recommendation,choices,proof,t.keys.length<p.tasks&&allowance(p,t.used)!==null);
    if(choice.opportunity)insights.push(choice.opportunity);
    for(const insight of insights){
     await step(t,'checking',({verified:'Independent review and local checks passed.',correction:'Correction verified.',decision:'Decision saved for review.',opportunity:'Follow-up saved for later.'})[insight.kind],{run:run.id,path:item.path,insight});
    }
    end=choice.end;extension=choice.extension;prior=choice.prior;source=item.path;
   }
   must(t.keys.length>0,'No reviewed changes available.');
   await remote();
   const m=assemble({repo,root,base:p.base,id,keys:t.keys,kind:'drafts',revision:local.revision});
   must(m.cases>0&&m.files===t.keys.length,'Combined checks incomplete.');
   if(p.replay)t.cases=m.cases;
   await remote();
   const lastContext=await desk.poll();
   must(!lastContext.jobs.length&&!lastContext.active.some(a=>p.components.includes(a.scope)),'Other work is active. Check HQ assignments.');
   const finalScan=await desk.scan(lastContext,p.intent?.scope);
   must(finalScan.prs!==null&&t.attempted.every(path=>finalScan.findings.some(x=>x.path===path&&(p.mode==='draft'||!x.overlaps.length&&!x.branches.length)))&&clean(),'Possible overlap or changed checkout. Inspect the candidate.');
   await remote();
   if(end?.outcome==='decision'&&p.mode!=='draft'){
    const message='Decision needed. The local patch is saved. Review before creating a branch or preview.';
    await step(t,'blocked',message,{insight:end});unlinkSync(journal);
    return message;
   }
   const extra=p.mode==='draft'?{}:await promote({repo,root,m,paths:t.attempted,mode:p.mode,image,guard:remote});
   const message=p.mode==='draft'?'Combined patch ready. Review the candidate before pilot use.':p.mode==='merge'?'Local branch ready. Check the candidate before pilot use.':'Local preview passed the smoke check. Open it on this Mac.';
   const status=end?.outcome==='decision'?'Local patch ready. A decision is needed before further work.':
    end?.outcome==='budget'?'Task or start limit reached. '+message:message;
   await step(t,'ready',status,{...extra,...(end?{insight:end}:{})});unlinkSync(journal);
   return status;
  }catch(e){
   objectives.stop();
   const reason=now()>=t.expires?'Time limit reached. Check saved work before another approval.':halt?'Stopped on this Mac. Inspect saved work before restarting.':describe(e);
   try{
    const phase=now()>=t.expires?'expired':halt?'stopped':'blocked';
    const insight={kind:'outcome',outcome:phase==='expired'?'budget':phase,reason,...(extension?.next?{next:extension.next}:{})};
    await step(t,phase,reason,p.intent?{insight}:{});
    unlinkSync(journal);
   }catch{}
   return reason;
  }finally{clearTimeout(timer);busy=false}
 }
 async function attention(){
  const a=await read();
  if(a?.phase==='pending'&&notified!==a.id){
   notified=a.id;
   notice(a.policy.intent||a.policy.replay?
    'A proposal is waiting for your review. Choose HQ → Approve loop… to check the scope and limits.':
    'Withdraw the previous proposal in Loops and refresh the scan to select a product goal.');
  }
 }
 return {prepare,start,recover,attention,stop(){halt=true;ticket=null;if(busy)objectives.stop()}};
}
