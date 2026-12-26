// What happens to a finished job's open pull request (docs/architecture/hq-shared-worker.md, "Merge").
// HQ holds no GitHub credentials, so the Mac that built the job does it with its own git and gh sign-in:
//
//   check   fetch main as it is now, put the pull request's commit on top in a throwaway clone and, only inside the
//           macOS sandbox (suites.mjs), run a full type check, ESLint on the changed files and the listed repository
//           tests that use them. No sandbox, no check, and then no Merge.
//   merge   only when HQ asks: a founder pressed Merge there or in Slack for exactly this commit, or it is a small
//           improvement of HQ's own that a founder allows (hq-improve.md). Everything is verified again; if
//           main moved, or this Mac has no record of its own check, the checks run again first.
//   close   the draft a newer version of the same task replaced, and only while it is still exactly this job's commit.
//   watch   GitHub's record of the HQ deployment that a merge started. Read only.
//
// It never force-pushes, never deletes a branch, never works around a branch rule, never touches a pull request this
// job did not open or that someone else committed to, and never runs code from the change outside the sandbox.
import {existsSync,lstatSync,mkdtempSync,readFileSync,realpathSync,rmSync,symlinkSync,writeFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {join,posix} from 'node:path';
import {sha256} from './digest.mjs';
import {write} from './handoff.mjs';
import {branchFor,calm,localEnv,netEnv,originOk,pullRequestBase,pullRequestRepository,run,undeliverable} from './deliver.mjs';
import {runnerText,suiteNames} from './rounds.mjs';
import {dependenciesMatch,once,runSuites,sandboxCommand,sealed,suiteCommands} from './suites.mjs';

// A merge to main rebuilds HQ and must never put the merchant app live. That promise rests on this script and on
// vercel.json calling it. If main's copy is not this exact one, nothing is merged from here until a person looked.
export const releaseGuard={command:'node scripts/vercel-ignore-build.mjs',script:'scripts/vercel-ignore-build.mjs',
 sha256:'ec9b623dcbcbf2311f427dbdc071c44e09448f53f4012a656f9e8183d3b7202d'};
export const limits={types:15,lint:5,all:40,memory:7168};
const commitId=/^[a-f0-9]{40}$/;
class Hold extends Error{constructor(reason,detail=''){super(reason);this.reason=reason;this.detail=detail}}
const need=(ok,reason,detail)=>{if(!ok)throw new Hold(reason,detail)};

/** The folders Vercel never uploads (.vercelignore): the type check must pass without them, as it has to there. */
export const leftOut=text=>String(text).split(/\r?\n/).map(l=>l.trim()).filter(l=>/^[\w.-]+(?:\/[\w.-]+)*\/$/.test(l)&&!l.split('/').includes('..')&&l!=='node_modules/'&&l!=='.git/').map(l=>l.slice(0,-1));

// ---- Which of the listed tests use a changed file: followed through imports, and through repository paths a test names.
const imported=/(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)(['"])([^'"\n]+)\1/g,quoted=/(['"`])([\w@./()[\]-]+\.(?:tsx?|mjs|cjs|jsx?|json|css|md|sql))\1/g;
const file=p=>{try{return lstatSync(p).isFile()}catch{return false}};
export function testsFor(root,scripts,changed){
 const wanted=new Set(changed),seen=new Map();
 const resolve=(from,spec)=>{
  const at=spec.startsWith('@/')?spec.slice(2):spec.startsWith('.')?posix.join(posix.dirname(from),spec):null;
  if(!at||at.startsWith('..'))return null;
  const bare=at.replace(/\.[cm]?js$/,'');
  return [at,...['.ts','.tsx','.mjs','.js','.json','/index.ts','/index.tsx','/index.js'].map(x=>at+x),bare+'.ts',bare+'.tsx'].find(p=>file(join(root,p)))||null;
 };
 const links=(f,named)=>{
  let text;try{text=readFileSync(join(root,f),'utf8')}catch{return []}
  return [...[...text.matchAll(imported)].map(m=>resolve(f,m[2])),
   ...(named?[...text.matchAll(quoted)].flatMap(m=>[posix.normalize(m[2]),posix.join(posix.dirname(f),m[2])]).filter(p=>!p.startsWith('..')&&wanted.has(p)):[])].filter(Boolean);
 };
 const uses=start=>{
  const queue=[start],been=new Set(queue);
  while(queue.length){
   const f=queue.pop();
   if(wanted.has(f))return true;
   const next=f===start?links(f,true):seen.get(f)||(seen.set(f,links(f,false)),seen.get(f));
   for(const n of next)if(!been.has(n)){been.add(n);queue.push(n)}
  }
  return false;
 };
 return suiteNames.filter(name=>suiteCommands(scripts?.[name])?.some(args=>args.filter(a=>/^(?:scripts|lib)\//.test(a)).some(uses)));
}

/**
 * One step. `ask`: {step:'check'|'merge'|'close'|'watch', number, branch, head, main?, fresh?, next?, merge?} from HQ.
 * `own`: what this Mac worked out from its own files: {goal, base, tree, files, patches:[{file,sha256}], record}.
 * Resolves to what HQ records (lib/living-map/hq-ship.ts); never rejects. remote, command, check, wait: tests only.
 */
export async function shipStep({repo,parent,ask,own,env,ghEnv,unsafe,signal,remote=null,command=sandboxCommand,check=sealed,wait=ms=>new Promise(r=>setTimeout(r,ms)),now=Date.now}){
 let work='';
 const watching=ask.step==='watch',closing=ask.step==='close';
 const gh=(args,{input,stop=signal}={})=>run('gh',args,{cwd:parent,env:ghEnv,input,signal:stop||undefined,timeout:60000});
 const api=(method,path,body,stop)=>gh(['api','--hostname','github.com','--method',method,'repos/'+pullRequestRepository+'/'+path,...(body?['--input','-']:[])],{...(body?{input:JSON.stringify(body)}:{}),stop});
 const read=async(path,stop=signal)=>{const r=await api('GET',path,null,stop);let v;try{v=JSON.parse(r.out)}catch{}need(r.ok&&v&&typeof v==='object','github_unreachable');return v};
 // The pull request, only if it is the one this job opened. {done} when it is already merged or closed.
 const look=async(stop=signal)=>{
  const pr=await read('pulls/'+ask.number,stop);
  need(pr.number===ask.number&&pr.head?.ref===ask.branch&&pr.head?.repo?.full_name?.toLowerCase()===pullRequestRepository.toLowerCase(),'head_changed');
  if(pr.merged===true){
   need(commitId.test(pr.merge_commit_sha||'')&&commitId.test(pr.head.sha||''),'github_unreachable');
   return {pr,done:{state:'merged',head:pr.head.sha,merge:pr.merge_commit_sha}};
  }
  if(pr.state==='closed')return {pr,done:{state:'closed',by_hand:true}};
  need(pr.base?.ref===pullRequestBase,'base_changed');
  need(pr.commits===1,'extra_commits');
  need(pr.head.sha===ask.head,'head_changed');
  return {pr,done:null};
 };
 const saved=()=>{try{const s=JSON.parse(readFileSync(own.record,'utf8'));return s&&typeof s==='object'&&s.head===ask.head?s:{}}catch{return {}}};
 // Merged by this Mac when it noted that it was about to; otherwise a person did it on GitHub.
 const mergedBy=async done=>{const s=saved();return {...done,by_hand:!s.asked,exact:!s.asked||done.head===ask.head&&await parentIs(done.merge,s.main)}};
 const parentIs=async(merge,main)=>{try{const c=await read('commits/'+merge,null);return c.parents?.[0]?.sha===main&&(!saved().tree||c.commit?.tree?.sha===saved().tree)}catch{return false}};
 try{
  if(watching){
   need(commitId.test(ask.merge),'ship_failed');
   const s=await read('commits/'+ask.merge+'/status');
   // Newest first. Vercel names a skipped or replaced build a success as well: only this exact sentence means it runs.
   const own=(Array.isArray(s.statuses)?s.statuses:[]).find(x=>typeof x?.context==='string'&&/^Vercel\b.*\bthreadflo-hq$/.test(x.context));
   if(!own||own.state==='pending')return {state:'deployment',live:'waiting'};
   if(own.state==='failure'||own.state==='error')return {state:'deployment',live:'failed'};
   return {state:'deployment',live:own.state==='success'&&/^Deployment has completed$/i.test(own.description||'')?'live':'unknown'};
  }
  need(Number.isSafeInteger(ask.number)&&ask.number>0&&commitId.test(ask.head)&&(ask.branch===branchFor(own.goal)||/^-[2-9]$/.test(String(ask.branch).slice(branchFor(own.goal).length))&&ask.branch.startsWith(branchFor(own.goal))),'ship_failed');
  const first=await look();
  if(first.done)return first.done.state==='merged'?await mergedBy(first.done):first.done;

  if(closing){
   const mark='<!-- threadflo-hq replaced -->';
   const notes=await read('issues/'+ask.number+'/comments?per_page=100');
   need(Array.isArray(notes),'github_unreachable');
   if(!notes.some(n=>typeof n?.body==='string'&&n.body.includes(mark))){
    const text='A newer version of this task was opened'+(Number.isSafeInteger(ask.next)&&ask.next>0?' as pull request '+ask.next:'')+', after a founder asked for changes. This draft is closed without merging. Its branch is kept.\n\n🤖 Generated by Threadflo HQ\n'+mark;
    need((await api('POST','issues/'+ask.number+'/comments',{body:text})).ok,'github_unreachable');
   }
   await api('PATCH','pulls/'+ask.number,{state:'closed'},null);
   const last=await look(null);
   need(last.done,'github_unreachable');
   return last.done.state==='merged'?await mergedBy(last.done):{state:'closed',by_hand:false};
  }

  // ---- Our own copy of main and of the pull request.
  need(!undeliverable(own.files).length,'sensitive_files');
  const origin=(...args)=>run('git',[...calm,'-C',repo,'remote','get-url',...args,'origin'],{env:netEnv(env),signal});
  const address=(await origin()).out.trim();
  need(originOk.test(address),'origin_mismatch');
  work=realpathSync(mkdtempSync(join(parent,'ship-')));
  const dest=join(work,'clone');
  need((await run('git',[...calm,'clone','--quiet','--shared','--no-checkout','--no-tags','--',repo,dest],{env:localEnv(env),signal})).ok,'ship_failed');
  const git=(args,extra={})=>run('git',[...calm,'-C',dest,...args],{signal,...extra,env:{...localEnv(env),...extra.env}});
  const get=async(args,reason='ship_failed',extra)=>{const r=await git(args,extra);need(r.ok,reason);return r.out.trim()};
  await get(['remote','remove','origin']);
  const fetchMain=async()=>{
   need((await run('git',[...calm,'-C',dest,'fetch','--quiet','--no-tags',remote||address,'+refs/heads/'+pullRequestBase+':refs/hq/base','+refs/heads/'+ask.branch+':refs/hq/head'],{env:netEnv(env),signal})).ok,'github_unreachable');
   return get(['rev-parse','refs/hq/base']);
  };
  let main=await fetchMain();

  // One commit, on this job's own starting commit, holding exactly the reviewed patches.
  need(await get(['rev-parse','refs/hq/head'])===ask.head,'head_changed');
  need(await get(['rev-list','--parents','-1',ask.head])===ask.head+' '+own.base,'extra_commits');
  await get(['read-tree',own.base]);
  for(const p of own.patches){
   let bytes;try{bytes=readFileSync(p.file)}catch{throw new Hold('patch_changed')}
   need(sha256(bytes)===p.sha256,'patch_changed');
   await get(['apply','--cached','--whitespace=error','-'],'patch_changed',{input:bytes});
  }
  const tree=await get(['write-tree']);
  need(tree===await get(['rev-parse',ask.head+'^{tree}'])&&(!own.tree||own.tree===tree),'patch_changed');
  const rows=(await get(['diff','--numstat','--no-renames','-z',own.base,ask.head])).split('\0').filter(Boolean).map(l=>l.split('\t'));
  const names=rows.map(r=>r[2]),sum=k=>rows.reduce((n,r)=>n+(/^\d+$/.test(r[k])?+r[k]:0),0);
  need(names.length>0&&names.every(f=>own.files.includes(f))&&!undeliverable(names).length,'sensitive_files');

  const github=async()=>{
   const v=await read('commits/'+ask.head+'/check-runs?per_page=100'),list=Array.isArray(v.check_runs)?v.check_runs:[];
   return {passed:list.filter(c=>c.conclusion==='success').length,failed:list.filter(c=>['failure','timed_out','startup_failure','action_required'].includes(c.conclusion)).length,running:list.filter(c=>c.status!=='completed').length};
  };
  // What merging would give: main with this commit on top, and main's own rule about releases.
  const combine=async()=>{
   const made=await git(['merge-tree','--write-tree','--no-messages',main,ask.head]);
   need(made.ok||made.code===1,'git_too_old');
   need(made.ok,'conflicts');
   const merged=made.out.trim();need(commitId.test(merged),'git_too_old');
   const show=async(f,reason)=>{const r=await git(['show',merged+':'+f]);need(r.ok,reason);return r.out};
   let vercel;try{vercel=JSON.parse(await show('vercel.json','release_guard_changed'))}catch{}
   need(vercel?.ignoreCommand===releaseGuard.command&&sha256(await show(releaseGuard.script,'release_guard_changed'))===releaseGuard.sha256,'release_guard_changed');
   // A workflow that releases by itself on a push to main would make the promise false as well.
   const flows=(await get(['ls-tree','-r','--name-only','-z',merged,'.github/workflows'])).split('\0').filter(Boolean);
   for(const f of flows)need(!/\bVERCEL_TOKEN\b|\bvercel(?:@[\w.]+)?\s+(?:deploy|--prod|promote)|api\.vercel\.com/i.test(await show(f,'release_guard_changed')),'release_guard_changed');
   return {merged,show};
  };
  /** The checks on `main` as it is in the clone. The clone is worthless afterwards: tests may write in it. */
  let checked=0;
  const verify=async()=>{
   // Tests ran in the last clone: start from a new one.
   need(!checked++,'ship_failed');
   const {merged,show}=await combine();
   const locked=await show('package-lock.json','dependencies_differ');
   let modules;try{modules=realpathSync(join(repo,'node_modules'));need(dependenciesMatch(readFileSync(join(modules,'.package-lock.json'),'utf8'),locked),'dependencies_differ')}catch{throw new Hold('dependencies_differ')}
   need(check({folder:parent,modules}),'sandbox_unavailable');
   const until=now()+limits.all*60000;
   const commit=await get(['commit-tree',merged,'-p',main,'-p',ask.head],'ship_failed',{input:'check\n',env:{GIT_AUTHOR_NAME:'HQ',GIT_AUTHOR_EMAIL:'hq@localhost',GIT_COMMITTER_NAME:'HQ',GIT_COMMITTER_EMAIL:'hq@localhost'}});
   await get(['checkout','--quiet','--force','--detach',commit]);
   symlinkSync(modules,join(dest,'node_modules'));
   const node=realpathSync(process.execPath),user=realpathSync(homedir());
   const tool=async(args,minutes,reason)=>{
    const home=realpathSync(mkdtempSync(join(parent,'home-')));
    try{
     const r=await once({...command({node,work:dest,home,modules,user},args),cwd:dest,timeout:Math.max(1000,Math.min(minutes*60000,until-now())),signal});
     need(!signal?.aborted,'stopped_on_mac');need(!r.late,'check_timeout');
     if(r.code===0&&!r.over)return;
     // tsc and ESLint end with 1 or 2 when they found something. Anything else is a tool that could not run.
     const found=reason==='types_failed'?/error TS\d/:/^\s*\d+:\d+\s+error\b/m,bad=[1,2].includes(r.code)&&found.test(r.out);
     const text=runnerText(r.out.split('\n').filter(l=>!bad||found.test(l)).slice(0,1).join('\n'),[dest,home,modules,realpathSync(repo),user],300);
     throw new Hold(bad?reason:'check_failed',text);
    }finally{rmSync(home,{recursive:true,force:true})}
   };
   // As on Vercel: without the folders it never receives, and with the file next build would write.
   const gone=leftOut(await show('.vercelignore','check_failed'));
   for(const d of gone)rmSync(join(dest,d),{recursive:true,force:true});
   if(!existsSync(join(dest,'next-env.d.ts')))writeFileSync(join(dest,'next-env.d.ts'),'/// <reference types="next" />\n/// <reference types="next/image-types/global" />\n');
   await tool(['--max-old-space-size='+limits.memory,'node_modules/typescript/bin/tsc','--noEmit','--incremental','false','--pretty','false','-p','.'],limits.types,'types_failed');
   const lint=names.filter(f=>/^(?:app|components|lib|pages|src)\/.*\.[jt]sx?$/.test(f)&&file(join(dest,f)));
   if(lint.length)await tool(['node_modules/eslint/bin/eslint.js','--quiet','--no-color','--',...lint],limits.lint,'lint_failed');
   // The tests come last: they are the only step that runs code from the change.
   await get(['checkout','--quiet','--force',commit,'--','.']);
   const suites=testsFor(dest,JSON.parse(await show('package.json','check_failed')).scripts,names);
   if(suites.length){
    let r;
    try{r=await runSuites({repo,source:dest,folder:parent,work:dest,base:commit,names:suites,signal,deadline:until,command,check})}
    catch{need(!signal?.aborted,'stopped_on_mac');throw new Hold('check_failed')}
    need(r.ok,now()>=until?'check_timeout':'tests_failed',r.ok?'':r.suite+': '+String(r.detail).split('\n')[0]);
   }
   write(own.record,{head:ask.head,main,tree:merged,suites});
   return {main,files:names.length,added:sum(0),removed:sum(1),linted:lint.length,suites};
  };

  if(ask.step==='check')return {state:'checked',head:ask.head,...await verify(),github:await github()};
  need(ask.step==='merge','ship_failed');
  need(ask.fresh===true,'merge_expired');
  // HQ says it was checked. Only this Mac's own record counts, and only for main as it is this second.
  if(saved().main!==main||!commitId.test(saved().tree||''))await verify();
  else need((await combine()).merged===saved().tree,'check_failed');
  // Main can move while the checks ran. The next press checks again; it never merges something else.
  const at=await run('git',[...calm,'ls-remote','--heads',remote||address,'refs/heads/'+pullRequestBase],{cwd:parent,env:netEnv(env),signal});
  need(at.ok,'github_unreachable');need(at.out.split('\t')[0]===main,'main_moving');
  const again=await look();
  if(again.done)return again.done.state==='merged'?await mergedBy(again.done):again.done;
  need(!signal?.aborted,'stopped_on_mac');

  // ---- From here a stop on this Mac no longer interrupts: it takes seconds, and half a merge helps nobody.
  const draft=again.pr.draft===true;
  if(draft)need((await gh(['pr','ready',String(ask.number),'--repo',pullRequestRepository],{stop:null})).ok,'merge_refused');
  const back=async()=>{if(draft)await gh(['pr','ready',String(ask.number),'--undo','--repo',pullRequestRepository],{stop:null})};
  try{
   let state='unknown';
   for(let n=0;n<10&&['unknown','draft',undefined].includes(state);n++){if(n)await wait(3000);const v=await look(null);if(v.done)return v.done.state==='merged'?await mergedBy(v.done):v.done;state=v.pr.mergeable===null?'unknown':v.pr.mergeable_state}
   // 'blocked' and 'behind' are branch rules. An administrator's sign-in could pass them; HQ does not.
   need(['clean','unstable','has_hooks'].includes(state),state==='dirty'?'conflicts':'not_mergeable');
   write(own.record,{...saved(),asked:new Date(now()).toISOString()});
   // `sha` makes GitHub refuse if anybody pushed in between.
   const r=await api('PUT','pulls/'+ask.number+'/merge',{sha:ask.head,merge_method:'merge'},null);
   // The answer may be lost, or say no although it is merged. The pull request itself decides.
   let end;
   for(let n=0;!end&&n<4;n++){if(n)await wait(2000);try{end=await look(null)}catch(e){if(!(e instanceof Hold)||e.reason!=='github_unreachable')throw e}if(end&&!end.done&&r.ok)end=null}
   if(!end)return null;
   if(end.done)return end.done.state==='merged'?await mergedBy(end.done):end.done;
   const {asked:_asked,...rest}=saved();write(own.record,rest);
   throw new Hold('merge_refused');
  }catch(e){await back();throw e}
 }catch(e){
  const reason=signal?.aborted?'stopped_on_mac':e instanceof Hold?e.reason:'ship_failed';
  if(watching)return {state:'deployment',live:'waiting'};
  if(closing)return reason==='github_unreachable'||reason==='stopped_on_mac'?null:{state:'open',reason};
  const detail=e instanceof Hold&&typeof e.detail==='string'?e.detail.replace(/[\x00-\x1f\x7f]/g,' ').trim().slice(0,300):'';
  return {state:'blocked',reason,...(detail&&!unsafe(detail)?{detail}:{})};
 }finally{if(work)rmSync(work,{recursive:true,force:true})}
}
