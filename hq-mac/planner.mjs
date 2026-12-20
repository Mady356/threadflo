// V6 is a read-only performance investigator. Never use remote text as code,
// file selectors, Git options, shell commands, or permission to spend.
import {execFileSync} from 'node:child_process';
import {readFileSync,existsSync,readdirSync} from 'node:fs';
import {join,posix} from 'node:path';
import {fileURLToPath} from 'node:url';
import {stripTypeScriptTypes} from 'node:module';
import {compile} from './objective.mjs';
import {Stop,write,fingerprint} from './handoff.mjs';
import {valid,privateText} from './sync.mjs';
import {gallery,galleryPath} from './gallery.mjs';
import {tallyPath} from './tally.mjs';
import {salesPath,compareSales} from './sales.mjs';
const engine=fileURLToPath(new URL(import.meta.url.includes('.app/Contents/Resources/')?'../MacOS/hq-engine':'./hq-engine',import.meta.url));
const must=(x,msg)=>{if(!x)throw new Stop(msg)};
const git=(cwd,...args)=>execFileSync('git',['-c','core.fsmonitor=false','-c','core.hooksPath=/dev/null','-C',cwd,...args],{timeout:4500,maxBuffer:8000000,encoding:'utf8',stdio:['ignore','pipe','ignore']});
const json=p=>JSON.parse(readFileSync(p,'utf8'));
const clean=s=>s.toLowerCase().replace(/[^a-z0-9]+/g,' ');
import {targets,baseline} from './performance.mjs';
export const patterns=[
 [targets['inventory-sale'],/inventory|stock|sale/,'inventory-sale','Stock checks at sale','Aggregate stock in one pass across products. Preserve duplicate lines, reservations, error priority and unit order. The isolated runner checks 1,921 cases and requires at least 10% lower median time and product ID reads.'],
 [targets['inventory-read'],/inventory|stock|colour/,'inventory-read','Inventory directory and item details','Reduce simulated read stages without changing the response or the calls made on any error path. Never start a read before its permission check. Keep POST unchanged.'],
 [galleryPath,/galler|photo|image|media/,'gallery','Product photos','Start the two authorized product reads together, including synchronous setup failures. Preserve product_media error priority, predicates and access, all row ordering, duplicates and main photos. Group by product once.'],
 [tallyPath,/tally|reconcil|bridge/,'tally','Tally reconciliation','Index first-match stock and count all matching item prefixes per batch in one pass. Preserve zeroes, duplicate and nested IDs, order, raw values, fields, hashes and inputs.'],
 [salesPath,/catalog|liked|sales/,'sales-liked','Liked product search','Limit reviewed profile requests to liked products only when a liked filter exists. Preserve ordinary search, authorization, ordering, errors and output.']
];
export function localWork(root,base){
 if(!root||!existsSync(root))return [];
 const paths=new Set();
 for(const entry of readdirSync(root,{withFileTypes:true})){
  if(!entry.isDirectory()||!valid(entry.name))continue;
  const dir=join(root,entry.name);
  for(const child of ['',...readdirSync(dir).filter(f=>/^task-[1-4]$/.test(f))]){
   for(const r of [0,1,2]){
    const file=join(dir,child,'round-'+r,'draft.json');
    if(existsSync(file)){
     const m=json(file);if(m.base===base)for(const f of m.files)paths.add(f);
    }
   }
  }
 }
 return [...paths]
}
function deps(source,path){
 const out=new Set();
 for(const [,p] of source.matchAll(/(?:from\s*|import\s*\(\s*)["']([.@][^"'\n]+)["']/g)){
  out.add((p.startsWith('@/')?p.slice(2):posix.join(posix.dirname(path),p)).replace(/\.[cm]?[jt]sx?$/,''));
 }
 return out
}
function conflict(a,b){
 const key=v=>v.path.replace(/\.tsx?$/,'');
 return a.deps.has(key(b))||b.deps.has(key(a))||[...a.deps].some(x=>b.deps.has(x))
}
export function inspect(path,src,pattern){
 const n=re=>(src.match(re)||[]).length;
 const awaits=n(/\bawait\b/g),reads=n(/\.from\s*\(/g),scans=n(/\.(?:filter|find|some)\s*\(/g),nested=n(/\.(?:map|forEach)\s*\([^;]{1,450}?\.(?:filter|find|some)\s*\(/g);
 const count=reads*2+Math.min(10,awaits)+scans+8*nested;
 const row={path,baseline:reads+' query sites, '+awaits+' awaits, '+scans+' array scans, '+nested+' possible nested scans',impact:'Possible repeated work',check:'static',reason:nested?'Index repeated lookups while preserving duplicates, missing values and ordering.':'Check independent reads and repeated filtering. Remove only provably redundant work.',points:count,deps:deps(src,path)};
 if(!pattern)return count>=5&&(reads>=2||nested||scans>=4)?row:null;
 const [, ,check,impact,reason]=pattern;
 Object.assign(row,{check,impact,reason,points:1000+count});
 try{
  if(Object.hasOwn(targets,check)){
   row.baseline=baseline(check,src,engine);
   if(check==='inventory-sale'&&!/ownedQuantity\(units,\s*productId\)/.test(src))row.blocked='Repeated per-product validation absent. Check for an existing optimization.';
   if(check==='inventory-read'&&src.includes('await catalogueBranch(actor,entity,true)')&&src.includes('await catalogueContext(actor,canonicalProductId)'))row.blocked='Read order affects permissions and failure paths. Investigate dependencies before parallelizing these queries.';
  }else if(check==='gallery'){
   const g=gallery(stripTypeScriptTypes(src,{mode:'transform'}),engine);
   row.baseline=(16-g.failed)+'/16 concurrent gallery checks on the current code';
   if(g.ok)row.blocked='Current source already passes the target checks.';
  }else if(check==='tally'){
   const body=src.split('const inventory =').at(-1).split('for (const item of inventory)')[0];
   const finds=(body.match(/canonicalStock\.(?:find|some)\(/g)||[]).length;
   const filters=(body.match(/rows\.filter\(/g)||[]).length;
   row.baseline=finds+' linear stock lookups and '+filters+' batch scans per item in the inventory mapping';
   if(!finds||!filters)row.blocked='Expected repeated scans absent. Inspect the current implementation.';
  }else{
   const b=compareSales(src,src).metrics[0];
   row.baseline=b.beforeBatches+' profile batches for 40 liked products from 5,000, '+b.beforeMs.toFixed(1)+' ms synthetic median';
  }
 }catch{row.blocked='Baseline unavailable or already optimized. Check this version first.'}
 return row;
}
export function investigate({repo,root,base,request,active=[],covered=[],prs=null}){
 const {goal,id,component}=request;
 must(valid(id)&&/^[a-f0-9]{40}$/.test(base)&&/^[a-z0-9_.-]+:[a-z0-9_.:-]+$/.test(component)&&typeof goal==='string'&&goal.trim()&&goal.length<=210&&!privateText(goal)&&!/[\x00-\x1f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/.test(goal),'Use a short performance goal with no sensitive details.');
 const words=clean(goal+' '+component.split(':').at(-1));
 const terms=[...new Set(words.split(' ').filter(t=>t.length>=4&&!/^(improve|make|time|threadflo|agents|speed|fast|faster|optimize|performance|work|latency|slow|reduce|load|query|queries|backend|workflow|response|loading|without|across|results|large|scale|audit|find|lookups|lookup|searching|merchant|every|should|more|better|screen|please|identify|help|want|this|that|from|with|have|operations|only|bottlenecks|products)$/.test(t)))];
 if(/inventory|stock/.test(words))terms.push('inventory','stock');
 if(/product/.test(words))terms.push('product');
 const perf=/fast|speed|performance|optimi|latenc|scale|responsive|slow|redundant|inefficient|bottleneck|repeated|instant|quicker|loading|load time/.test(clean(goal));
 const connected=Array.isArray(prs);
 const files=git(repo,'ls-tree','-r','-l',base,'--','lib','app/api').split('\n').flatMap(line=>{
  const m=line.match(/^100(?:644|755) blob ([a-f0-9]{40})\s+(\d+)\t([\w/\[\]@().-]+\.ts)$/);
  if(!m||Number(m[2])>190000||/(?:^|\/)(?:[^/]*\.(?:spec|test|d)\.ts|auth[^/]*|secrets?[^/]*|credentials?[^/]*)$/.test(m[3]))return [];
  const path=m[3],pattern=patterns.find(p=>p[0]===path);
  const score=terms.filter(w=>path.includes(w)).length+(pattern?.[1].test(words)?10:0);
  return score||(!terms.length&&perf)?[{path,pattern,score,blob:m[1]}]:[]
 }).sort((a,b)=>b.score-a.score||a.path.localeCompare(b.path)).slice(0,70);
 const saved=localWork(root,base);
 const rows=[];
 for(const {path,pattern,score,blob} of files){
  const src=git(repo,'cat-file','blob',blob);
  if(privateText(src)||src.includes('\0'))continue;
  const r=inspect(path,src,pattern);if(!r)continue;
  r.points+=score*15;
  const name=posix.basename(path,'.ts');
  const matches=(prs||[]).filter(p=>p.text.includes(path)||name!=='route'&&p.text.includes(name+'.ts')||pattern&&!Object.hasOwn(targets,pattern[2])&&pattern[1].test(clean(p.title))||!pattern&&name!=='route'&&clean(p.title).includes(clean(name))).slice(0,5);
  if(saved.includes(path)||covered.some(x=>x.base===base&&x.files.includes(path)))r.blocked='A saved draft already covers this file on this commit.';
  else if(active.some(x=>x.scope===component||x.files.includes(path)))r.blocked='An open HQ assignment may overlap.';
  else if(matches.length)r.blocked='Check possible overlap with '+matches.map(p=>'#'+p.number).join(', ')+'.';
  else if(!connected)r.blocked='Open PRs unavailable. Reconnect GitHub and plan again.';
  else if(!perf)r.blocked='V6 supports performance goals. Specify the operation to speed up.';
  rows.push(r)
 }
 rows.sort((a,b)=>b.points-a.points||a.path.localeCompare(b.path));
 const selected=[],items=[];
 for(const r of rows.slice(0,8)){
  if(!r.blocked&&selected.some(x=>conflict(x,r)))r.blocked='Shares a dependency with a higher-ranked task. Recheck separately.';
  if(!r.blocked&&r.check==='static')r.blocked='Investigation only. No compatible behavior suite or benchmark for this file.';
  if(!r.blocked&&selected.length===3)r.blocked='Deferred to keep the first batch to three tasks.';
  if(!r.blocked)selected.push(r);
  const {points,deps,...detail}=r;items.push({rank:items.length+1,...detail});
 }
 const text=selected.length?['HQ V5: objective','Goal: '+goal.trim(),'Base: '+base,selected.map(r=>'Component: '+component+'\nFiles: '+r.path+'\nChecks: '+r.check+'\n'+r.reason+' Preserve permissions, query limits, data contracts, error handling and order. No new imports. Dispute if no safe measured improvement is available.').join('\n---\n')].join('\n'):'';
 if(text)compile(text,base);
 return {id,component,base,goal,scanned:files.length,prs:prs?.length||0,connected,items,text,starts:selected.length*2,maximum:selected.length*6,minutes:45,dependency:'Ranked by workflow match, available checks and repeated work. Direct and shared imports screened. PR matching uses titles and descriptions. Only supported synthetic checks qualify for execution. Static findings are for investigation.'}
}
export async function pullRequests(call){
 try{
  const raw=await call({op:'macPRs'});
  const a=raw?.result?.structuredContent??(raw?.result?.content?JSON.parse(raw.result.content.find(x=>x.type==='text').text):raw);
  if(!Array.isArray(a.issues))return null;
  const rows=a.issues.map(p=>({number:Number(p.issue_number??p.number??p.display_url?.split('/').pop()),title:String(p.title),text:(p.title+' '+p.body).toLowerCase()})).filter(p=>Number.isSafeInteger(p.number)&&p.number>0);return rows.length===a.issues.length?rows.sort((a,b)=>a.number-b.number):null
 }catch{return null}
}
export function planner({call,root,repo,dir,local,now=Date.now}){
 const file=id=>join(dir,'hq6-plan-'+id+'.json');
 async function poll(){
  const ctx=await call({op:'macNext'});if(!ctx.request)return;
  const {id,component}=ctx.request;must(valid(id),'Invalid request.');
  let saved;
  if(existsSync(file(id)))saved=json(file(id));
  else{
   const prs=await pullRequests(call);
   const data=investigate({...ctx,root,repo,base:local.revision(),prs});
   saved={data,created:now(),prs:fingerprint(prs)};write(file(id),saved)
  }
  const ack=await call({op:'macPlan',id,component,data:saved.data});
  must(ack.id===id,'Plan not confirmed.');
  return saved.data.text?'Plan ready in the Living Map':'Investigation ready · check blockers'
 }
 async function selected(){
  const {selected:a}=await call({op:'macSelected'});
  must(a&&valid(a.id)&&existsSync(file(a.id)),'Select a fresh plan in the Living Map on this Mac.');
  const s=json(file(a.id)),p=s.data;
  must(p.id===a.id&&a.text===p.text&&a.base===p.base&&p.component===a.component&&p.text&&p.connected&&now()-s.created<3600000&&local.revision()===p.base,'Plan expired or commit changed. Request a new plan.');
  const prs=await pullRequests(call);
  must(prs&&fingerprint(prs)===s.prs,'Open PRs changed. Request a new plan.');
  const plan=compile(p.text,p.base);
  must(!plan.groups.some(g=>g.tasks.some(t=>t.checks.mode==='static')),'Plan contains static-only work. Prepare a new measured plan.');
  must(!plan.groups.flatMap(g=>g.tasks.flatMap(t=>t.files)).some(f=>localWork(root,p.base).includes(f)),'A local draft appeared. Plan again.');
  return p
 }
 return {poll,selected}
}
