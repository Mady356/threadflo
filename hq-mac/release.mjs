// Local candidates only. A report is never permission to merge a branch or apply SQL.
import {openSync,readSync,closeSync,readFileSync,readdirSync,lstatSync,realpathSync,mkdirSync,rmSync,writeFileSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {git,capacity} from './discovery.mjs';
import {fingerprint,Stop,replaySet,write,safePath} from './handoff.mjs';
import {valid,privateText} from './sync.mjs';
import {evaluate} from './evaluate.mjs';
import {stripTypeScriptTypes} from 'node:module';
const digest=p=>createHash('sha256').update(p).digest('hex');
function hashFile(path){
 const fd=openSync(path,'r'),hash=createHash('sha256'),buf=Buffer.alloc(65536);
 try{let n;while((n=readSync(fd,buf,0,buf.length,null)))hash.update(buf.subarray(0,n));return hash.digest('hex')}
 finally{closeSync(fd)}
}
const ensure=(ok,msg)=>{if(!ok)throw new Stop(msg)};
function read(root,p,raw=false){
 const st=lstatSync(p);
 ensure(st.isFile()&&st.nlink===1&&st.size<5000000&&realpathSync(p)===join(realpathSync(root),p.slice(root.length+1)),'Invalid local receipt.');
 return raw?readFileSync(p):JSON.parse(readFileSync(p,'utf8'));
}
const known={'lib/inventory/domain.ts':'inventory-sale','lib/server/product-media.ts':'gallery','lib/server/sales-catalogue.ts':'sales-liked','app/api/colour-inventory/route.ts':'inventory-read','lib/bridge/shop-reconciliation.ts':'tally'};
export function archive(root,base){
 const drafts=[],agents={},seen=new Set();
 for(const agent of ['codex','claude','cursor'])agents[agent]={agent,starts:0,builds:0,reviewed:0,accepted:0,corrections:0,blocked:0,duration:0,measured:0,usd:0,priced:0};
 if(!existsSync(root))return {drafts,agents:Object.values(agents)};
 for(const id of readdirSync(root).filter(valid)){
  const folder=join(root,id);let v;
  try{v=read(root,join(folder,'v4.json'));if(!Array.isArray(v.ledger)||!v.outcome)continue}catch{continue}
  for(const e of v.ledger){
   const a=agents[e.provider];if(!a||!Object.hasOwn(agents,e.provider))continue;
   a.starts++;if(e.role==='build')a.builds++;if(e.role==='review')a.reviewed++;
   if(e.outcome==='blocked')a.blocked++;
   if(e.exited>=e.spawned&&e.spawned){a.measured++;a.duration+=e.exited-e.spawned}
   if(Number.isFinite(e.usage?.usd)&&e.usage.usd>=0){a.usd+=e.usage.usd;a.priced++}
  }
  for(const [i,c] of (v.children||[]).entries())try{
   const row=c.snapshot.rounds.at(-1);
   if(!row||![0,1,2,3].includes(row.number))continue;
   const dir=join(folder,'task-'+(i+1),'round-'+row.number),m=read(root,join(dir,'draft.json'));
   if(!['claude','codex'].includes(m.builder)||m.schema!==2||m.id!==id||fingerprint(m)!==row.digest||m.sha256!==row.sha256||m.tree!==row.tree||!m.files?.length)continue;
   agents[m.builder].corrections+=row.number;
   if(c.phase!=='review'||!row.tests?.ok||row.verdict!=='pass'||row.review?.sha256!==m.sha256)continue;
   const review=v.ledger.findLast(x=>x.task===i+1&&x.role==='review');
   if(!review||review.outcome!=='review'||!['codex','cursor','claude'].includes(review.provider)||review.provider===m.builder||row.reviewer!==review.provider)continue;
   const verdict=read(root,join(dir,'review.json'));
   if(verdict.sha256!==m.sha256||verdict.verdict!=='pass'||digest(read(root,join(dir,'draft.patch'),true))!==m.sha256)continue;
   if(seen.has(m.sha256))continue;seen.add(m.sha256);agents[m.builder].accepted++;
   if(m.base!==base||m.files.length!==1)continue;
   const path=m.files[0];safePath(path);
   const mode=known[path]||(row.checks?.mode==='array-reads'?'array-reads':null);
   if(!mode||privateText(path))continue;
   drafts.push({key:m.sha256,path,builder:m.builder,reviewer:review.provider,mode,previous:row.tests.count||0,task:i+1,session:id,dir,m});
  }catch{continue}
 }
 return {drafts,agents:Object.values(agents)};
}
export function migrationIssues(paths,changes){
 const ids=new Set(),issues=[];
 for(const p of paths){
  const version=p.match(/(?:^|\/)migrations\/(\d+).*\.sql$/i)?.[1];if(!version)continue;
  if(ids.has(version))issues.push('Duplicate migration '+version);ids.add(version);
 }
 for(const line of changes)if(/migrations\/.*\.sql$/i.test(line)&&!line.startsWith('A\t'))issues.push('Existing migration changed or removed');
 return [...new Set(issues)];
}
function branchCandidate(repo,folder,base,refs){
 const temp=join(folder,'temporary-'+randomUUID());
 try{
  git(repo,['clone','--shared','--no-checkout','--quiet','--',repo,temp]);
  git(temp,['remote','remove','origin']);
  let prior=base;
  for(const sha of refs){
   ensure(/^[0-9a-f]{40}$/.test(sha),'Invalid branch revision.');
   let tree;try{tree=git(temp,['merge-tree','--write-tree',prior,sha]).trim()}catch{throw new Stop('Branch conflict or unsupported git merge-tree. Inspect locally before retrying.')}
   ensure(/^[0-9a-f]{40}$/.test(tree),'Branch conflict. Resolve outside the candidate.');
   prior=git(temp,['-c','user.name=HQ preview','-c','user.email=hq@local.invalid','commit-tree',tree,'-p',prior,'-p',sha,'-m','Local candidate preview']).trim();
  }
  const tree=git(temp,['rev-parse',prior+'^{tree}']).trim();
  const changes=git(temp,['diff','--no-renames','--name-status',base,prior]).trim().split('\n').filter(Boolean);
  ensure(changes.length,'Selected changes are already included.');
  const errors=migrationIssues(git(temp,['ls-tree','-r','--name-only',prior]).split('\n'),changes);
  ensure(!errors.length,errors[0]);
  for(const line of changes){
   const path=line.split('\t')[1];safePath(path);
   ensure(/^[a-zA-Z0-9._@/()\[\]-]+$/.test(path)&&!privateText(path),'Inspect private or nonstandard paths separately.');
   if(!line.startsWith('D')&&/\.(?:ts|mts|cts)$/.test(path)&&!path.endsWith('.d.ts'))stripTypeScriptTypes(git(temp,['cat-file','blob',prior+':'+path]),{mode:'transform'});
  }
  git(temp,['diff','--check',base,prior]);
  // Bundle preserves binary files without putting any source in the cloud report.
  git(temp,['update-ref','refs/heads/hq-candidate',prior]);
  git(temp,['bundle','create',join(folder,'candidate.bundle'),'refs/heads/hq-candidate','^'+base]);
  git(temp,['bundle','verify',join(folder,'candidate.bundle')]);
  return {tree,files:changes.length,cases:0,artifact:'candidate.bundle',detail:'Clean Git integration. TypeScript syntax and migration names checked. Application tests, migration rehearsal and rollback verification still required.'};
 }catch(e){throw new Stop(e instanceof Stop?e.message:'Git integration or syntax check failed. Inspect branch conflicts, Git support and migration history.')}
 finally{rmSync(temp,{recursive:true,force:true})}
}
export function assemble({repo,root,base,id,keys,kind,revision}){
 ensure(valid(id)&&base===revision()&&/^[a-f0-9]{40}$/.test(base)&&Array.isArray(keys)&&keys.length>0&&keys.length<=4&&new Set(keys).size===keys.length,'Invalid or stale selection.');
 ensure(capacity(root).slots>0,'Low disk space or memory. No candidate started.');
 const folder=join(root,'candidate-'+id);mkdirSync(folder,{mode:0o700});
 try{
  let result;
  if(kind==='branches')result=branchCandidate(repo,folder,base,keys);
  else{
   ensure(kind==='drafts','Invalid candidate kind.');
   const choices=archive(root,base).drafts;
   const items=keys.map(key=>choices.find(r=>r.key===key));
   ensure(items.every(Boolean)&&new Set(items.map(x=>x.path.toLowerCase())).size===items.length,'Missing, duplicated, changed or overlapping drafts.');
   result=replaySet(repo,folder,base,items,(dest,tree)=>{
    const results=items.map(item=>{
     const r=evaluate(dest,item.m,{v4:true,files:[item.path],checks:{mode:item.mode}});
     ensure(r.ok&&r.count>0,'A combined behavior check or benchmark failed.');
     return {key:item.key,path:item.path,cases:r.count,detail:r.detail};
    });
    const patch=git(dest,['diff','--cached','--full-index','--no-ext-diff','--no-textconv','--no-renames',base]);
    ensure(!privateText(patch),'Candidate requires private inspection.');
    writeFileSync(join(folder,'candidate.patch'),patch,{mode:0o600,flag:'wx'});
    return {tree,files:items.length,cases:results.reduce((n,x)=>n+x.cases,0),results,artifact:'candidate.patch',detail:'Combined checks passed. Review the local patch and run application acceptance before release.'};
   });
  }
  ensure(base===revision(),'The installed branch changed. Rebuild the candidate.');
  const manifest={id,base,kind,keys,...result,sha256:hashFile(join(folder,result.artifact)),created:Date.now(),released:false};
  write(join(folder,'manifest.json'),manifest);
  return manifest;
 }catch(e){
  for(const name of ['candidate.patch','candidate.bundle'])rmSync(join(folder,name),{force:true});
  throw e;
 }
}
