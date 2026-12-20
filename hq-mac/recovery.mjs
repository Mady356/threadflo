import {usageReport} from './usage.mjs';
import {targets} from './performance.mjs';
import {tallyPath} from './tally.mjs';
// Review-only and continuation grants are separate. Neither mutates the HQ claim.
import {continueDrafts,describePlan} from './continuation.mjs';
import {verdict,parseV3} from './contract.mjs';
import {salesPath} from './sales.mjs';
import {galleryPath} from './gallery.mjs';
import {randomUUID} from 'node:crypto';
import {existsSync,readFileSync,lstatSync,realpathSync,mkdirSync,rmSync,unlinkSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {fingerprint,write,safePath,sensitive,Stop,prepareReview,placeDiff,assertUnchanged} from './handoff.mjs';
import {must,inlinePatch,recordReview,reviewBrief,safeText} from './review.mjs';
import {evaluate} from './evaluate.mjs';

const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
function read(file,cap=1024*1024){
 const s=lstatSync(file);
 must(s.isFile()&&s.nlink===1&&s.size<=cap,'Unsafe or oversized local receipt.');
 return JSON.parse(readFileSync(file,'utf8'));
}
function directory(root,...parts){
 const p=join(root,...parts);
 must(lstatSync(p).isDirectory()&&realpathSync(p)===p,'Session folder must be a local directory without links.');
 return p;
}
const describe=e=>e instanceof Stop&&!sensitive(e.message)?e.message:'Could not verify the local session, files or Git replay. Check the original checkout.';
function settled(dir,id,sha,reviewer){
 const key=join(dir,'reviewed-'+id+'-'+sha+'.json');
 if(!existsSync(key))return false;
 const prior=read(key);
 must(prior.id===id&&prior.sha256===sha&&prior.provider===reviewer&&['pass','fix','escalate'].includes(prior.verdict),'Review history is inconsistent.');
 return prior;
}
export function inspect(root,dir,id,base,repair=false){
 must(typeof id==='string'&&uuid.test(id),'Enter the original V4 or V5 component session UUID.');
 const parent=directory(realpathSync(root),id),v=read(join(parent,'v4.json'));
 must(typeof v.outcome==='string'&&v.outcome.startsWith('V4 · Stopped')&&Array.isArray(v.children)&&v.children.length>=1&&v.children.length<=4,'Choose a stopped batch with saved drafts.');
 must(/^[a-f0-9]{40}$/.test(base)&&v.outcome.split('\n').includes('Base '+base),'The configured checkout must be at the original commit.');
 const items=[];
 for(const [index,c] of v.children.entries()){
  const task=index+1,row=c.snapshot?.rounds?.at(-1);
  if(!row||c.phase==='review'||row.verdict||row.review)continue;
  must(Number.isSafeInteger(row.number)&&row.number>=0&&row.number<=3,'Invalid round number.');
  const source=directory(parent,'task-'+task,'round-'+row.number);
  const m=read(join(source,'draft.json'),65536);
  must(m.schema===2&&m.id===id&&m.base===base&&fingerprint(m)===row.digest&&m.sha256===row.sha256&&m.tree===row.tree&&/^[a-f0-9]{40}$/.test(m.tree)&&(v.outcome.includes('Round '+row.number+' · '+m.sha256)||v.outcome.includes('Round '+row.number+' of '+c.snapshot.limit+' corrections · '+m.sha256)),'Draft identity, commit or digest changed.');
  must(['claude','codex','gemini','local','cloud'].includes(m.builder)&&typeof m.component==='string'&&/^[\w.:-]{1,100}$/.test(m.component)&&typeof m.requested==='string'&&m.requested.length>0&&m.requested.length<=6000,'Invalid draft scope.');
  // A correction would start the builder again. Code goes to a cloud service only as part of an
  // HQ job, where both approvals name the service. Such a draft can still be reviewed here.
  must(!(repair&&m.builder==='cloud'),'A cloud-built draft cannot be corrected from this menu. Review it here, or queue the job again in HQ.');
  safeText(Buffer.from(m.requested));
  must(Array.isArray(m.files)&&m.files.length>0&&m.files.length<=16&&fingerprint(m.files)===fingerprint(row.files),'Changed files differ from the draft.');
  for(const p of m.files){safePath(p);must(/^[A-Za-z0-9_@()[\].\/-]+$/.test(p)&&p.split('/').every(x=>x&&!x.startsWith('.')),'Invalid saved file path.')}
  inlinePatch(source,m);
  const build=v.ledger.filter(e=>e.task===task&&e.role==='build').at(-1);
  must(build?.provider===m.builder&&build.outcome==='review','Missing successful build receipt.');
  const entry=v.ledger.find(e=>e.task===task&&e.role==='review'&&e.started>=build.finished);
  const provider=row.reviewer??entry?.provider??(m.builder==='claude'?'codex':'claude');
  must(['claude','codex','gemini','cursor'].includes(provider)&&provider!==m.builder&&(!entry||provider===entry.provider),'Independent reviewer mismatch.');
  const prior=settled(dir,id,m.sha256,provider);
  if(prior&&(!repair||prior.verdict!=='fix'))continue;
  const item={task,source,m,provider,round:row.number};
  if(repair){
   if(prior){
     must(uuid.test(prior.runId),'Invalid review reference.');
     const run=directory(realpathSync(root),'review-'+prior.runId);
     const status=read(join(run,'review-run.json'));
     must(status.session===id&&status.base===base&&status.runId===prior.runId&&status.tasks.some(x=>x.task===task&&x.sha256===m.sha256&&x.provider===provider&&x.verdict==='fix'),'Review session mismatch.');
     const step=directory(run,'task-'+task);
    const raw=JSON.stringify(read(join(step,'review.json'),65536));
    safeText(Buffer.from(raw));
    item.answer=verdict(raw,m);
    const ack=read(join(step,'review-response.json'));
    must(ack.valid&&ack.provider===provider&&ack.sha256===m.sha256&&item.answer.verdict==='fix'&&
     fingerprint(verdict(ack.response,m))===fingerprint(item.answer),'Review receipt differs from the findings.');
   }
   const check=row.checks||{mode:'static'};
   const inventory=Object.keys(targets).find(k=>m.files.length===1&&targets[k]===m.files[0]&&['static',k].includes(check.mode));
   if(check.mode==='array-reads'&&m.files.length===1&&m.files[0].endsWith('.ts'))item.checks={mode:'array-reads'};
   else if(inventory)item.checks={mode:inventory};
   else if(m.files.length===1&&m.files[0]===galleryPath&&['static','gallery'].includes(check.mode))item.checks={mode:'gallery'};
   else if(m.files.length===1&&m.files[0]===tallyPath&&['static','tally'].includes(check.mode))item.checks={mode:'tally'};
   else if(check.mode==='sales-liked'&&m.files.length===1&&m.files[0]===salesPath)item.checks={mode:'sales-liked'};
   else{
    const spec=check.mode==='cases'?JSON.stringify({fn:check.fn,cases:check.rows.map(r=>[r.args,r.expected.value])}):check.mode;
    item.checks=parseV3({provider:m.builder},'HQ V3: review with '+provider,['Files: '+m.files.join(','),'Checks: '+spec,'Validate saved scope'],true).checks;
    must(fingerprint(item.checks)===fingerprint(check),'Saved check specification changed.');
   }
  }
  items.push(item);
 }
 if(repair){
  const paths=[];
  must(items.length<=3&&items.every(x=>x.m.component===items[0].m.component),'Inconsistent component scopes.');
  for(const x of items)for(const file of x.m.files){
   const f=file.toLowerCase();
   must(!paths.some(p=>p===f||p.startsWith(f+'/')||f.startsWith(p+'/')),'Overlapping saved tasks.');
   paths.push(f);
  }
 }
 must(items.length,'No missing reviews remain for this session. Existing verdicts are final for these bytes.');
 return {id,base,receipt:fingerprint(v),items};
}

export function recovery({dir,root,repo,local,receipts,notify=()=>{},now=Date.now}){
 let offer,busy=false,stopped=false,active;
 const lock=join(dir,'review-pending.json');
 const pause=()=>must(!['pending.json','verification-pending.json','objective-pending.json'].some(x=>existsSync(join(dir,x))),'Wait for pending HQ work to finish.');
 function prepare(id,repair=false){
  offer=null;pause();
  must(!busy&&!existsSync(lock),'Another local review is pending.');
  must(typeof id==='string'&&uuid.test(id),'Enter a valid session UUID.');
  must(!existsSync(join(dir,'continued-'+id+'.json')),'Already continued. Open the saved-batch report.');
  const plan=inspect(root,dir,id,local.revision(),repair);
  if(repair){
   offer={plan,token:randomUUID(),expiry:now()+300000,repair:true};
   return {...describePlan(plan),token:offer.token};
  }
  const token=randomUUID();
  const preview=['Original session '+id,'Pinned commit '+plan.base,
   'Only incomplete reviews · static checks only · original HQ result stays blocked',
   ...plan.items.flatMap(({task,m,provider,round})=>['','Task '+task+' · round '+round+' · '+m.builder+' → '+provider,m.files.join(', '),'SHA-256 '+m.sha256,m.requested])].join('\n');
  offer={plan,token,expiry:now()+5*60000};
  return {token,preview,count:plan.items.length};
 }
 function stop(){stopped=true;offer=null;if(active?.cancel)active.cancel();else if(active)local.stop(active)}
 async function run(token,repair=false){
  const ticket=offer;offer=null;
  must(!busy&&ticket&&ticket.token===token&&now()<ticket.expiry,'Review preview is stale or already used. Preview again.');
  must(!!ticket.repair===repair,'Preview mode changed. Preview again.');
  if(repair){
   busy=true;stopped=false;
   try{return await continueDrafts({root,dir,repo,local,receipts,notify,now,lock,plan:ticket.plan,inspect,token,stopped:()=>stopped,setJob:j=>{active=j}})}
   finally{busy=false}
  }
  const {plan}=ticket,runId=randomUUID(),folder=join(root,'review-'+runId);
  const deadline=now()+45*60000;
  const status={runId,session:plan.id,base:plan.base,started:now(),tasks:[],state:'checking'};
  function save(){write(join(folder,'review-run.json'),status)}
  const guard=()=>{
   pause();
   must(!stopped&&now()<deadline,'Review stopped or time limit reached. Nothing restarts automatically.');
   must(local.revision()===plan.base&&local.hasSpace(),'Branch, commit or available space changed.');
  };
  function checkPlan(){
   guard();
   const current=inspect(root,dir,plan.id,plan.base);
   const remaining=plan.items.filter(x=>!status.tasks.some(t=>t.task===x.task&&t.verdict));
   must(current.receipt===plan.receipt&&fingerprint(current.items)===fingerprint(remaining),'Saved draft or reviewer changed after preview.');
  }
  checkPlan();
  for(const {provider} of plan.items)must(receipts()[provider]?.status==='Passed','Verify '+provider+' in the Mac menu before reviewing.');
  mkdirSync(folder,{mode:0o700});
  writeFileSync(lock,JSON.stringify({runId}),{mode:0o600,flag:'wx'});
  busy=true;stopped=false;
  try{
   save();write(join(dir,'last-review.json'),{id:runId});
   for(const {task,source,m,provider,round} of plan.items){
    checkPlan();
    const step=join(folder,'task-'+task),dest=join(step,'review');
    mkdirSync(step,{mode:0o700});
    const item={task,round,sha256:m.sha256,provider,files:m.files};
    status.tasks.push(item);save();
    notify('Verifying task '+task+' against '+m.base.slice(0,10));
    prepareReview(root,dest,repo,m,source);
    const tests=evaluate(dest,m,{checks:{mode:'static'},v4:true});
    assertUnchanged(dest,m);
    write(join(step,'tests.json'),{...tests,sha256:m.sha256});
    must(tests.ok,'Static checks failed before review.');
    const diffFile=placeDiff(root,dest,m,source);
    const brief={id:runId,component:m.component,provider,...reviewBrief(source,m,diffFile)};
    const info=local.preflight(provider);
    must(!info.error&&info.base===m.base&&receipts()[provider]?.status==='Passed','Reviewer preflight failed for '+provider+'.');
    checkPlan();
    item.started=now();item.version=info.cli;save();
    notify('Review only · '+provider+' · task '+task);
    active=local.work(brief,m.base,{review:true,prepared:true,folder:step,dest,v3:true,v4:true,bin:info.bin,timeout:Math.min(900000,deadline-now())});
    while(!['review','blocked'].includes(active.phase)){
     guard();await new Promise(r=>setTimeout(r,150));
    }
    item.finished=now();item.usage=active.usage;save();
    const result=active;active=null;
    checkPlan();
    must(result.phase==='review','Reviewer did not finish. No automatic retry.');
    unlinkSync(join(dest,diffFile));assertUnchanged(dest,m);
    let answer;
    try{answer=recordReview(step,m,provider,result.report)}
    catch(e){
     if(!(e instanceof Stop)||!e.message.startsWith('Review rejected:'))throw e;
     item.summary=describe(e);status.reason=(status.reason||'')+'Task '+task+' · '+item.summary+' ';
     rmSync(dest,{recursive:true,force:true});save();continue;
    }
    write(join(step,'review.json'),answer);
    item.verdict=answer.verdict;item.summary=answer.summary;
    write(join(dir,'reviewed-'+plan.id+'-'+m.sha256+'.json'),{id:plan.id,provider,runId,sha256:m.sha256,verdict:item.verdict});
    save();rmSync(dest,{recursive:true,force:true});
    if(item.verdict!=='pass')status.reason=(status.reason||'')+'Task '+task+' needs attention ('+item.verdict+'). ';
   }
   status.state=status.reason?'Needs attention':'Reviewed locally';
  }catch(e){
   if(active?.cancel)active.cancel();else if(active)local.stop(active);
   status.state='Stopped';status.reason=describe(e);
  }finally{
   active=null;busy=false;status.finished=now();
   try{
    save();
    const body=[status.state,status.reason||'', 'Original session '+plan.id,'Commit '+plan.base,
     'Local review only. No builds, approvals, HQ updates, merges or releases. Original session stays blocked.',
     'Static checks only. Any previous behavioral or integration checks still apply.',usageReport(status.tasks.filter(t=>t.started)),
     ...status.tasks.flatMap(t=>['','Task '+t.task+' · '+t.provider+' · '+(t.verdict||'incomplete'),t.sha256,t.files.join(', '),t.summary||'',t.usage?.usd===undefined?'Estimate unavailable':'Estimated compute USD '+t.usage.usd])];
    writeFileSync(join(folder,'Report.txt'),body.join('\n'),{mode:0o600,flag:'wx'});
   }finally{unlinkSync(lock)}
  }
  return {message:(status.reason||'Local review finished.')+' Open latest saved-batch report. The original HQ session is unchanged.',id:runId};
 }
 return {prepare,run,stop,get pending(){return existsSync(lock)},interrupted(){
  const {runId,continuation}=read(lock);must(uuid.test(runId),'Invalid recovery record.');
  unlinkSync(lock);
  return 'Local review interrupted. Inspect '+(continuation?'':'review-')+runId+' before another preview. No automatic retry.';
 }};
}
