// Steward jobs: four read-only checks a founder asks for in HQ
// (docs/architecture/hq-shared-worker.md, "Steward jobs"). No agent or model
// starts. Each check is deterministic code from this repository
// (lib/living-map/agents/), run in a throwaway clone of the job's commit by
// steward-run.mjs. Two of them read GitHub through the gh command already signed
// in on this Mac, with GET requests only. Nothing is written anywhere: the only
// output is the receipt HQ records. Pure helpers, no side effects on import.
import {createHash} from 'node:crypto';

export const stewardFormat='threadflo-hq-mac/steward/1';
export const stewardReceiptFormat='threadflo-hq-mac/steward-receipt/1';
export const stewardPolicy='read-only-steward-v1';
export const stewardLimits={minutes:10,bytes:2000000,receipt:15000,rows:60,history:4,historyLine:4000};
// The four checks. github: it needs gh on this Mac. reads: what the plan says it reads.
export const stewards={
 'release-steward':{github:true,name:'Check releases',
  reads:'The main branch, the deployments GitHub lists for this repository and the migration file names at those commits.'},
 'stack-librarian':{github:true,name:'Check pull request stacks',
  reads:'The 40 most recently updated pull requests with their reviews and checks, and the branch list.'},
 'findings-triage':{github:false,name:'Triage findings',
  reads:'The engineering backlog and the files it cites, at this commit.'},
 'evaluation-steward':{github:false,name:'Compare evaluations',
  reads:'The registered evaluations at this commit. It runs their own scoring scripts and compares the scores with the last run HQ recorded.'}};
const outside='Nothing is changed, pushed, merged or deployed, and no database is contacted. The report is a suggestion: nothing in it approves, rates or closes anything.';
const boundaries={
 github:'Read only. No agent or model starts. This Mac reads GitHub through its own signed-in gh command, with GET requests only, and runs this repository\'s checking code in a throwaway clone of this commit with no remote. '+outside,
 checkout:'Read only. No agent or model starts and GitHub is not read. This Mac runs this repository\'s checking code in a throwaway clone of this commit with no remote, and deletes the clone. '+outside};
const commit=/^[0-9a-f]{40}$/,digest=/^[0-9a-f]{64}$/;
const sha256=text=>createHash('sha256').update(text,'utf8').digest('hex');
export const isSteward=packet=>packet?.kind==='steward';
// "Mady356/threadflo" from the repository address every packet names.
export const repoSlug=url=>(/^https:\/\/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+?)(?:\.git)?$/.exec(String(url))||[])[1]||'';

// The earlier scores an evaluation run is compared with: history lines HQ took
// from the last finished run. Only that check carries them.
export function historyOf(spec){
 const h=spec?.history;
 if(h===undefined)return [];
 if(spec.agent!=='evaluation-steward'||!Array.isArray(h)||!h.length||h.length>stewardLimits.history)return null;
 return h.every(line=>typeof line==='string'&&line.length>1&&line.length<=stewardLimits.historyLine&&!/[\x00-\x1f\x7f]/.test(line))?h:null;
}

// The plan of a steward job. Nothing is planned by an agent and nothing on this
// Mac changes it: the same packet gives the same plan on any Mac.
export function stewardPlan(spec){
 const s=spec&&Object.hasOwn(stewards,spec.agent)?stewards[spec.agent]:null,history=historyOf(spec);
 if(!s||spec.policy!==stewardPolicy||!commit.test(spec.baseline)||!repoSlug(spec.repository)||history===null)return {error:'packet_invalid'};
 return {plan:{format:stewardFormat,kind:'steward',agent:spec.agent,base:spec.baseline,source:s.github?'github':'checkout',reads:s.reads,
  ...(spec.agent==='evaluation-steward'?{compares:String(history.length)}:{}),
  limits:{starts:'0',minutes:String(stewardLimits.minutes)},boundary:boundaries[s.github?'github':'checkout']}};
}

// ---- GitHub for the release check. api(path) is ghGet from
// scripts/hq-agents/snapshot-github.mjs: one REST GET through gh, nothing else.
const ref=name=>encodeURIComponent(name).replace(/%2F/g,'/');
const kindOf=name=>/prod/i.test(name)?'production':/stag/i.test(name)?'staging':'preview';
const migrationFile=/^\d+_[A-Za-z0-9_.-]+\.sql$/;
// What GitHub shows about deployments, as the snapshot the Release Steward reads.
// This Mac cannot see any database, so applied migrations are always "not observed".
export async function releaseSnapshot({api,repo,now}){
 const notes=[],base='repos/'+repo;
 const attempt=async(path,fallback,note)=>{try{return await api(path)}catch{notes.push(note);return fallback}};
 const info=await api(base);
 const branch=typeof info?.default_branch==='string'?info.default_branch:'main';
 const head=await api(base+'/commits/'+ref(branch));
 const main=commit.test(head?.sha)?head.sha:null;
 const listed=await attempt(base+'/deployments?per_page=30',null,'deployments_not_readable');
 const seen=new Map();
 // The two newest deployments of each environment, newest first as GitHub lists them. Previews: the newest three in all.
 for(const d of Array.isArray(listed)?listed:[]){
  if(!Number.isSafeInteger(d?.id)||typeof d.environment!=='string'||!d.environment)continue;
  const list=seen.get(d.environment)||[];
  if(list.length<2)seen.set(d.environment,[...list,d]);
 }
 const deployments=[],environments=[];
 let previews=0;
 for(const [name,list] of seen){
  const kind=kindOf(name);
  if(kind==='preview'&&++previews>3){notes.push('older_previews_left_out');continue}
  if(environments.length>=8){notes.push('environments_limited_to_8');break}
  environments.push({name,kind,appliedMigrations:null});
  for(const d of list){
   const statuses=await attempt(base+'/deployments/'+d.id+'/statuses?per_page=1',null,'deployment_status_not_readable');
   const state=Array.isArray(statuses)&&typeof statuses[0]?.state==='string'?statuses[0].state:'unknown';
   deployments.push({id:String(d.id),project:repo.split('/')[1],environment:name,sha:commit.test(d.sha)?d.sha:null,
    state:state==='success'?'READY':state.toUpperCase().slice(0,20),createdAt:String(d.created_at??''),
    ...(kind==='preview'&&typeof d.ref==='string'?{branch:d.ref.slice(0,120)}:{})});
  }
 }
 const shas=[...new Set(deployments.map(d=>d.sha).filter(Boolean))].slice(0,8);
 const comparisons=[],migrations=[];
 const files=async sha=>{
  const list=await attempt(base+'/contents/supabase/migrations?ref='+sha,null,'migration_files_not_readable');
  if(Array.isArray(list))migrations.push({sha,files:list.map(f=>f?.name).filter(n=>typeof n==='string'&&migrationFile.test(n))});
 };
 if(main){
  await files(main);
  for(const sha of shas){
   if(sha===main){comparisons.push({base:sha,head:main,status:'identical',aheadBy:0,behindBy:0});continue}
   const c=await attempt(base+'/compare/'+sha+'...'+main,null,'comparison_not_readable');
   if(c&&['ahead','behind','identical','diverged'].includes(c.status)&&Number.isSafeInteger(c.ahead_by)&&Number.isSafeInteger(c.behind_by))
    comparisons.push({base:sha,head:main,status:c.status,aheadBy:c.ahead_by,behindBy:c.behind_by});
   await files(sha);
  }
 }
 return {schemaVersion:1,capturedAt:now,repository:repo,main:{sha:main},comparisons,migrations,environments,deployments,collectionNotes:[...new Set(notes)]};
}
// How far main is from the commit this HQ job is pinned to: the commit HQ itself runs.
export async function hqComparison({api,repo,base,main}){
 if(!commit.test(main))return null;
 if(main===base)return {status:'identical',aheadBy:0,behindBy:0};
 try{
  const c=await api('repos/'+repo+'/compare/'+base+'...'+main);
  return ['ahead','behind','identical','diverged'].includes(c?.status)&&Number.isSafeInteger(c.ahead_by)&&Number.isSafeInteger(c.behind_by)
   ?{status:c.status,aheadBy:c.ahead_by,behindBy:c.behind_by}:null;
 }catch{return null}
}

// ---- Each engine's report, as the short rows HQ shows. Text from a source (a
// pull request title, a branch name) is data: it never sets a row's tone.
const words=s=>String(s??'').replaceAll('_',' ');
const plural=(n,one,many=one+'s')=>n+' '+(n===1?one:many);
const order={attention:0,unverified:1,info:2,ok:3};
const sorted=rows=>rows.map((r,i)=>[r,i]).sort((a,b)=>order[a[0].tone]-order[b[0].tone]||a[1]-b[1]).map(([r])=>r);
const caveat=c=>typeof c==='string'?words(c):c&&typeof c==='object'?[words(c.code),c.detail].filter(Boolean).join(': '):'';
const distance=c=>!c?'how far main is from it is not known':c.status==='identical'?'main is the same commit'
 :c.status==='ahead'?'main is '+plural(c.aheadBy,'commit')+' ahead':c.status==='behind'?'it is '+plural(c.behindBy,'commit')+' ahead of main'
 :'main and it have diverged ('+c.aheadBy+' ahead, '+c.behindBy+' behind)';

export function compactRelease(report,snapshot,{base,hq}){
 const main=snapshot.main?.sha,at=sha=>snapshot.migrations.find(m=>m.sha===sha)?.files;
 const rows=[{tone:!hq?'unverified':hq.status==='identical'?'ok':'attention',title:'Threadflo HQ',
  detail:'HQ runs commit '+base.slice(0,7)+', the commit this job is pinned to; '+distance(hq)+'.',...(main&&main!==base?{ref:'compare/'+base+'...'+main}:{})}];
 for(const e of report.ledger){
  const m=e.main||{};
  const relation={identical:'main is the same commit',main_ahead:'main is '+(m.commitsAhead??'some')+' commits ahead',deployed_ahead:'it is ahead of main',
   diverged:'main and it have diverged'}[m.relation]||'how far main is from it is not known';
  const known=e.pendingFromMain?.status==='known';
  // Not from the engine: the file names main has that the deployed commit does not.
  const mine=e.deployedSha&&main?at(main):null,theirs=e.deployedSha?at(e.deployedSha):null;
  const added=mine&&theirs?mine.filter(f=>!theirs.includes(f)):null;
  rows.push({tone:{hazard:'attention',attention:'attention',clear:'ok'}[e.status]||'unverified',
   title:[e.environment,e.project,e.branch].filter(Boolean).join(' · '),
   detail:[e.deployedSha?'Deployed commit '+e.deployedSha.slice(0,7)+'; '+relation+'.':'No deployed commit was read for this environment.',
    known?plural(e.pendingFromMain.count,'migration')+' in main '+(e.pendingFromMain.count===1?'is':'are')+' not applied here.'
     :'Applied migrations were not checked: this job cannot see any database.',
    e.codeAheadOfSchema?.status==='hazard'?'The deployed code needs migrations this environment lacks.':'',
    added?.length?'main adds '+plural(added.length,'migration file')+' since this commit: '+added.slice(0,3).join(', ')+(added.length>3?' and '+(added.length-3)+' more':'')+'.':'',
    ...(e.caveats||[]).slice(0,2).map(c=>c.detail)].filter(Boolean).join(' '),
   ...(e.deployedSha&&commit.test(m.sha)&&e.deployedSha!==m.sha?{ref:'compare/'+e.deployedSha+'...'+m.sha}:{})});
 }
 for(const c of report.checklist)if(!['recorded_satisfied','waived_by_record'].includes(c.status)){
  const missing=(c.requiredEvidence||[]).filter(r=>!r.present).map(r=>words(r.kind));
  const status=words(c.status);
  rows.push({tone:'unverified',title:'Release gate · '+c.title,detail:status.charAt(0).toUpperCase()+status.slice(1)+'.'+(missing.length?' Still needed: '+missing.join(', ')+'.':'')});
 }
 return {headline:plural(report.ledger.length,'deployed environment')+' read from GitHub · main at '+(main?main.slice(0,7):'an unknown commit'),rows,
  caveats:[...(report.caveats||[]).map(caveat),...(snapshot.collectionNotes||[]).map(words),
   'Deployments are what GitHub lists. A deployment made without Git information does not appear.']};
}

export function compactStacks(report,snapshot){
 const title=n=>snapshot.pulls.find(p=>p.number===n)?.title||'';
 const rows=sorted(report.findings.map(f=>({tone:{attention:'attention',unverified:'unverified'}[f.status]||'info',
  title:'#'+f.subject+' · '+words(f.kind),detail:[title(f.subject)&&'“'+String(title(f.subject)).slice(0,80)+'”',f.detail,
   f.pulls?.length>1?'With '+f.pulls.filter(n=>n!==f.subject).map(n=>'#'+n).join(', ')+'.':''].filter(Boolean).join(' '),
  ...(Number.isSafeInteger(f.subject)?{ref:'pull/'+f.subject}:{})})));
 const open=snapshot.pulls.filter(p=>p.state==='open').length;
 return {headline:plural(open,'open pull request')+' in '+plural(report.stacks.length,'stack')+' · '+plural(snapshot.pulls.length,'pull request')+' read',rows,
  caveats:[...(report.caveats||[]).map(caveat),...(snapshot.collectionNotes||[]).slice(0,6).map(words),
   'There is no earlier snapshot to compare with, so "since your last visit" is not shown.']};
}

export function compactTriage(report){
 const tone={still_open:'attention',evidence_missing:'unverified',needs_human:'unverified',likely_resolved:'ok'};
 const says={still_open:'still open',evidence_missing:'its evidence is missing',needs_human:'a person needs to look',likely_resolved:'likely resolved'};
 const rows=report.proposals.map(p=>({tone:tone[p.proposedStatus]||'unverified',
  title:p.findingId+' · '+p.priorityBasis.severity+' · '+(says[p.proposedStatus]||words(p.proposedStatus)),
  detail:['Recorded as '+words(p.recordedStatus)+(p.changesRecordedStatus?'; this check suggests otherwise.':'.'),'Why: '+p.reasons.map(words).join(', ')+'.',
   p.priorityBasis.owner&&'Owner: '+p.priorityBasis.owner+'.',...p.caveats.map(c=>words(c)+'.')].filter(Boolean).join(' ')}));
 const n=report.counts.proposed;
 return {headline:plural(report.proposals.length,'finding')+' re-checked · '+n.still_open+' still open · '+n.needs_human+' for a person · '+n.evidence_missing+
  ' with missing evidence · '+n.likely_resolved+' likely resolved',rows,
  caveats:[...report.caveats.map(caveat),'Rows are in suggested priority order. The backlog file is unchanged.']};
}

// runs: [{evaluation,adapter,role,result}] where result is stewardRun()'s, or {failed:'…'} when the scoring script did not run.
export function compactEvaluations(runs){
 const rows=[],history=[];
 for(const {evaluation,role,adapter,result} of runs){
  const name=evaluation+' · '+role+' ('+adapter.split('/').at(-1)+')';
  if(!result?.ok){rows.push({tone:'unverified',title:name,detail:'No score: '+(result?.failed||(result?.errors||[]).slice(0,2).join('; ')||'the report could not be read')+'.'});continue}
  const d=result.diff,b=d.baseline;
  rows.push({tone:d.verdict==='regressed'?'attention':d.verdict==='incomparable'?(d.reasons.includes('no_baseline')?'info':'unverified'):'ok',
   title:name+' · '+(d.reasons.includes('no_baseline')?'first recorded run':d.verdict),
   detail:[d.current.passed+' of '+d.current.cases+' cases pass ('+d.scoreLabel+').',
    b?'Last run: '+b.passed+' of '+b.cases+(b.sha?' at commit '+String(b.sha).slice(0,7):'')+'.':'No earlier run in HQ to compare with.',
    d.newlyFailing.length?'Newly failing: '+d.newlyFailing.slice(0,6).join(', ')+(d.newlyFailing.length>6?' and '+(d.newlyFailing.length-6)+' more':'')+'.':'',
    d.newlyPassing.length?'Newly passing: '+d.newlyPassing.slice(0,6).join(', ')+'.':'',
    d.reasons.filter(r=>r!=='no_baseline').length?'Why: '+d.reasons.filter(r=>r!=='no_baseline').map(words).join(', ')+'.':'',
    role==='control'?'This adapter is a control and is meant to keep failing.':''].filter(Boolean).join(' ')});
  history.push(result.line.trim());
 }
 const scored=runs.filter(r=>r.result?.ok);
 return {headline:plural(scored.length,'evaluation run')+' scored · '+rows.filter(r=>r.tone==='attention').length+' regressed',rows,history,
  caveats:[...new Set(scored.flatMap(r=>r.result.diff.caveats))].map(caveat)};
}

// The candidate HQ records for a steward job. Short text only: no file contents,
// no pull request bodies. screen(text,limit) returns the text when it is safe to
// send to HQ, else ''. unsafe(text) is the app's private-text screen.
const tones=['attention','unverified','info','ok'];
const allowedRef=/^(?:pull\/\d{1,7}|compare\/[0-9a-f]{40}\.\.\.[0-9a-f]{40})$/;
export function stewardReceipt({spec,plan,planSha256,report,ranAt,screen,unsafe}){
 if(!report||typeof report!=='object'||!Array.isArray(report.rows)||!digest.test(planSha256))return {error:'report_rejected'};
 let withheld=0;
 const say=(text,limit)=>{const t=screen(typeof text==='string'?text:'',limit);if(!t&&typeof text==='string'&&text.trim())withheld++;return t};
 const all=report.rows.filter(r=>r&&typeof r==='object'&&tones.includes(r.tone)).map(r=>({tone:r.tone,title:say(r.title,140)||'Withheld',detail:say(r.detail,480),
  ...(typeof r.ref==='string'&&allowedRef.test(r.ref)?{ref:r.ref}:{})}));
 if(all.length!==report.rows.length)return {error:'report_rejected'};
 const history=spec.agent==='evaluation-steward'&&Array.isArray(report.history)
  ?report.history.filter(l=>typeof l==='string'&&l.length<=stewardLimits.historyLine&&!/[\x00-\x1f\x7f]/.test(l)&&!unsafe(l)).slice(0,stewardLimits.history):[];
 const body={format:stewardReceiptFormat,kind:'steward',agent:spec.agent,base:spec.baseline,planSha256,ranAt,headline:say(report.headline,200),
  rows:all.slice(0,stewardLimits.rows),omitted:Math.max(0,all.length-stewardLimits.rows),withheld:0,
  caveats:(Array.isArray(report.caveats)?report.caveats:[]).map(c=>say(c,240)).filter(Boolean).slice(0,8),
  ...(history.length?{history}:{}),
  kept:'This Mac only read. Nothing was changed, and no file text was sent to HQ.'};
 body.withheld=withheld;
 const size=()=>JSON.stringify(body).length;
 const cut=n=>{for(const r of body.rows)r.detail=r.detail.slice(0,n)};
 // Shorten details first. Then leave out rows from the end: the rows are in
 // order of importance, and the count of rows left out is kept.
 for(const n of [240,120])if(size()>stewardLimits.receipt)cut(n);
 while(size()>stewardLimits.receipt&&body.rows.length){body.rows.pop();body.omitted++}
 if(size()>stewardLimits.receipt||unsafe(JSON.stringify(body)))return {error:'report_withheld'};
 const artifactSha256=sha256(JSON.stringify(body));
 const verificationKey=sha256(JSON.stringify({source:spec.baseline,repository:spec.repository,artifact:artifactSha256,inputs:{planSha256,agent:spec.agent}}));
 // A report is never "ready": a founder reads it and decides.
 return {artifactSha256,verificationKey,verdict:'human_review',receipt:body};
}
