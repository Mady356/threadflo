import {execFileSync} from 'node:child_process';
import {statfsSync} from 'node:fs';
import {freemem,totalmem} from 'node:os';
import {posix} from 'node:path';
import {randomUUID} from 'node:crypto';
import {inspect,patterns,localWork} from './planner.mjs';
import {generate,signature} from './generated.mjs';
import {privateText} from './sync.mjs';
import {fingerprint,safePath,Stop} from './handoff.mjs';
export function git(repo,args,input){
 return execFileSync('git',['-c','core.hooksPath=/dev/null','-c','core.fsmonitor=false','-c','protocol.file.allow=always','-C',repo,...args],{
  input,env:{PATH:process.env.PATH,HOME:process.env.HOME,LANG:'C',GIT_TERMINAL_PROMPT:'0',GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',GIT_NO_LAZY_FETCH:'1'},
  encoding:input?'buffer':'utf8',timeout:25000,maxBuffer:12000000,stdio:['pipe','pipe','pipe']});
}
export function capacity(root){
 const {bavail,bsize}=statfsSync(root),disk=Math.floor(bavail*bsize/1048576),ram=Math.floor(freemem()/1048576),memory=Math.floor(totalmem()/1048576);
 return {disk,ram,memory,slots:disk<2048||ram<128?0:disk<6144||ram<1024?1:2};
}
const clean=p=>/^[\w@()\[\]./-]{1,200}$/.test(p)&&!privateText(p)&&!/(^|\/)(auth|secrets?|credentials?|node_modules|dist|vendor|\.git|fixtures)([.-]|\/|$)/i.test(p);
const protectedPath=p=>/(?:auth|billing|permission|accounting|payment|secret|token|password|migration|security|webhook|bank|tax)/i.test(p);
export function scope(p){
 return /bridge|tally/.test(p)?'module:bridge':/inventory|stock/.test(p)?'module:inventory':/sales|catalogue/.test(p)?'module:sales':/purchase/.test(p)?'module:purchase':'technology:agents';
}
function sources(repo,paths){
 const data=new Map();let bytes=0;let pending=[],size=0;
 function flush(){
  if(!pending.length)return;
  const result=git(repo,['cat-file','--batch'],Buffer.from(pending.map(x=>x.blob).join('\n')+'\n'));
  let pos=0;
  for(const p of pending){
   const end=result.indexOf(10,pos);
   if(result.toString('utf8',pos,end)!==p.blob+' blob '+p.size)throw new Stop('Unexpected Git object.');
   const src=result.toString('utf8',end+1,end+1+p.size);pos=end+2+p.size;
   if(!src.includes('\0')&&!privateText(src))data.set(p.path,src);
  }
  pending=[];size=0;
 }
 for(const p of paths){
  if(bytes+p.size>48000000)continue;
  if(size>3500000||pending.length>=200)flush();
  pending.push(p);size+=p.size;bytes+=p.size;
 }
 flush();return data;
}
export function branches(repo,base){
 const refs=git(repo,['for-each-ref','--sort=-committerdate','--count=200','--format=%(objectname) %(refname:short)','refs/heads','refs/remotes']).trim().split('\n');
 const out=[],seen=new Set([base]);
 for(const line of refs){
  const [sha,name]=line.split(' ');
  if(!name||name.length>200||!clean(name)||seen.has(sha)||!/^[a-f0-9]{40}$/.test(sha))continue;
  seen.add(sha);
  try{
   const [behind,ahead]=git(repo,['rev-list','--count','--left-right',base+'...'+sha]).trim().split(/\s+/).map(Number);
   const paths=git(repo,['diff','--name-only',base+'...'+sha]).trim().split('\n').filter(Boolean);
   out.push({name,sha,ahead,behind,changes:paths.length,migrations:paths.filter(p=>/migrations\/.*\.sql$/.test(p)).length,paths});
  }catch{continue}
  if(out.length>=32)break;
 }
 return out;
}
function trace(path,src,all){
 const deps=new Set();
 for(const [,p] of src.matchAll(/(?:from\s*|import\s*\(\s*)['"]([.@][^'"\n]+)['"]/g)){
  const stem=p.startsWith('@/')?p.slice(2):posix.join(posix.dirname(path),p);
  for(const ext of ['','.ts','.tsx','/index.ts','.js'])if(all.has(stem+ext)){deps.add(stem+ext);break}
 }
 return [...deps];
}
export function indexRepo(repo,base){
 const files=git(repo,['ls-tree','-rl',base]).split('\n').flatMap(l=>{
  const m=l.match(/^100(?:644|755) blob ([0-9a-f]{40})\s+(\d+)\t(.+)$/);
  if(!m||m[3].split('/').some(v=>v.startsWith('.'))||!clean(m[3])||!/(?:\.[cm]?[jt]sx?|\.sql)$/.test(m[3])||m[3].endsWith('.d.ts'))return [];
  try{safePath(m[3])}catch{return []}
  return [{path:m[3],blob:m[1],size:Number(m[2])}];
 });
 const all=sources(repo,files.filter(x=>x.size<=190000).sort((a,b)=>Number(!patterns.some(p=>p[0]===a.path))-Number(!patterns.some(p=>p[0]===b.path))));
 const graph=new Map(),parents=new Map(),functions=new Map(),tables=new Map(),seen=new Map();
 const add=(m,k,p)=>m.set(k,[...new Set([...(m.get(k)||[]),p])]);
 for(const [path,src] of all){
  const deps=trace(path,src,all);graph.set(path,deps);for(const d of deps)add(parents,d,path);
  for(const [,name] of src.matchAll(/\b(?:function|const)\s+([a-zA-Z_]\w*)\s*(?:=\s*(?:async\s*)?)?\(/g))add(functions,name,path);
  for(const [,name] of src.matchAll(/\b(?:from|rpc)\(\s*['"](\w+)['"]/g))add(tables,name,path);
  if(src.length>=500)add(seen,fingerprint(src.replace(/\s+/g,' ')),path);
 }
 const closure=p=>{const list=[p],visited=new Set(list);for(const name of list)for(const f of graph.get(name)||[])if(!visited.has(f)){visited.add(f);list.push(f)}return list};
 return {all,graph,parents,functions,tables,seen,closure,total:files.length};
}
// Completed checks reappear as blocked after a draft is saved. Keep their
// *fresh* rows in view for dependency checks and final overlap validation.
export function findingWindow(rows,retain=[]){
 const pinned=new Set(retain.slice(0,4));
 const keep=rows.filter(r=>pinned.has(r.key));
 const fill=rows.filter(r=>!pinned.has(r.key)).slice(0,60-keep.length);
 const chosen=new Set([...keep,...fill]);
 return rows.filter(r=>chosen.has(r));
}
export function discover({repo,root,base,prs,active=[],covered=[],risks=[],now=Date.now(),retain=[]}){
 const ix=indexRepo(repo,base),refs=branches(repo,base),saved=localWork(root,base),rows=[],tests=/[.\/-](?:test|spec|tests|__tests__)(?:[.\/-]|$)/;
 let generated=0;
 for(const [path,src] of ix.all){
  if(tests.test(path)||path.endsWith('.sql'))continue;
  const component=scope(path),pattern=patterns.find(p=>p[0]===path),eligible=path.endsWith('.ts')&&!protectedPath(path)&&/^(lib|app\/api)\//.test(path);
  const imports=ix.graph.get(path),users=ix.parents.get(path)||[],variables=[...src.matchAll(/\b(?:from|rpc)\(\s*['"](\w+)['"]/g)].map(m=>m[1]);
  const repeated=variables.filter((a,i)=>variables.indexOf(a)!==i);
  const nested=(src.match(/\.(?:map|forEach|filter|reduce)\s*\([^;]{1,420}?\.(?:filter|find|some|includes)\s*\(/g)||[]).length;
  const inside=[...src.matchAll(/\bfor\s*\([^)]{1,180}\)[^{}]{0,50}\{[^}]{0,300}?\b([a-zA-Z_]\w*)\s*\(/g)].map(m=>m[1]).filter(n=>ix.functions.has(n)).map(n=>n.slice(0,60));
  const duplicates=ix.seen.get(fingerprint(src.replace(/\s+/g,' ')))?.filter(x=>x!==path)||[];
  const gap=!users.some(p=>tests.test(p))&&users.length>=3;
  const debt=(src.match(/\b(?:TODO|FIXME|HACK|XXX)\b/g)||[]).length;
  const findings=[nested&&nested+' potentially nested scans',repeated.length&&repeated.length+' repeated table or RPC references',inside.length&&'Loop calls '+inside.slice(0,3).join(', '),duplicates.length&&'Duplicate of '+duplicates[0],gap&&'No direct test import found',debt&&debt+' maintenance notes'].filter(Boolean);
  const generatedTarget=eligible&&!imports.length&&generated<8&&/\.(?:find|filter|includes|indexOf|some)\(/.test(src)&&signature(src);
  if(!findings.length&&!pattern&&!generatedTarget)continue;
  let reason='Inspect evidence and define a behavioral test before dispatch.',check='static',blocked='',impact=duplicates.length?'Duplicate implementation':nested||inside.length?'Repeated lookup':repeated.length?'Repeated data access':gap?'Coverage gap':'Maintenance',baseline=findings.join(' · ').slice(0,285);
  if(pattern&&eligible){
   const details=inspect(path,src,pattern);({reason,check,impact,baseline}=details);blocked=details.blocked||'';
  }else if(generatedTarget){
   generated++;
   try{
    const proof=generate(src);check='array-reads';impact='Repeated numeric scans';
    baseline=proof.count+' generated cases · '+proof.reads+' reads · negative control detected';
    reason='Reduce array reads in '+proof.name+' by at least ten percent. Keep the exact export, errors, order and input immutability.';
   }catch{blocked='Generated inputs were insufficient. Define independent checks.'}
  }
  const overlaps=(prs||[]).filter(p=>p.text.includes(path.toLowerCase())||pattern&&!check.startsWith('inventory')&&pattern[1].test(p.title.toLowerCase())).map(p=>p.number);
  const refsTouch=refs.filter(r=>r.paths.includes(path)).map(r=>r.name);
  const activeWork=active.some(a=>a.scope===component||a.files?.includes(path));
  if(saved.includes(path)||covered.some(c=>c.base===base&&c.files.includes(path)))blocked='A saved draft already covers this revision.';
  else if(activeWork)blocked='Work is active on this component.';
  else if(overlaps.length)blocked='Review overlap with '+overlaps.slice(0,4).map(n=>'#'+n).join(', ')+'.';
  else if(!prs)blocked='Reconnect GitHub before dispatch.';
  else if(protectedPath(path))blocked='Sensitive scope requires founder review.';
  else if(check==='static')blocked||='Investigation only. A supported suite is required.';
  const priority=Math.min(100,(blocked?0:40)+(pattern?25:0)+Math.min(18,users.length*2)+Math.min(18,nested*7+inside.length*3+repeated.length*2)+(/inventory|sale|purchase|product/.test(path)?12:0)+Math.min(12,risks.filter(x=>x.component===component).length*4));
  rows.push({key:fingerprint([base,path,check]),path,component,impact,priority,check,reason,baseline:baseline||'Baseline unavailable',blocked,imports:imports.slice(0,6),callers:users.length,tables:[...new Set(variables)].filter(t=>t.length<=120).slice(0,6),overlaps:overlaps.slice(0,6),branches:refsTouch.slice(0,4),confidence:check==='static'?'Heuristic':'Fixture',effort:check==='static'?'Investigate':'2–6 starts'});
 }
 rows.sort((a,b)=>Number(!!a.blocked)-Number(!!b.blocked)||b.priority-a.priority||a.path.localeCompare(b.path));
 const list=findingWindow(rows,retain);
 for(const row of list){
  const deps=ix.closure(row.path);row.depends=list.filter(r=>r!==row&&deps.includes(r.path)).map(r=>r.key);
 }
 return {base,scanned:ix.all.size,total:ix.total,edges:[...ix.graph.values()].reduce((n,x)=>n+x.length,0),functions:ix.functions.size,tables:ix.tables.size,prs:prs?.length??null,checked:now,found:rows.length,findings:list,refs:refs.map(({paths,...r})=>r)};
}
