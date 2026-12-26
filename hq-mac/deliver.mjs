// A finished build job opens one DRAFT pull request (docs/architecture/hq-shared-worker.md,
// "Delivery"). The agents never push: they work in clones with no remote. This module takes
// the patches they left on this Mac, checks them again, makes one commit on the job's own
// starting commit and pushes that commit to a new hq/job-… branch with this Mac's own git
// sign-in. gh, already signed in here, opens the draft. No token is read, printed or stored.
//
// It only opens drafts: it never merges, marks ready, approves, comments, deletes, force-pushes
// or touches a branch that exists. What a founder may ask for afterwards is in ship.mjs. Running it again after a crash finds the branch and pull request it made.
import {spawn,spawnSync} from 'node:child_process';
import {existsSync,lstatSync,mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {sha256} from './digest.mjs';
import {safePath,write} from './handoff.mjs';
import {sensitive} from './difficulty.mjs';

export const pullRequestRepository='Mady356/threadflo';
export const pullRequestBase='main';
const pullRequestAddress=n=>'https://github.com/'+pullRequestRepository+'/pull/'+n;
export const hqAddress='https://hq.threadflo.in';
export const originOk=/^(https:\/\/github\.com\/|git@github\.com:)Mady356\/threadflo(\.git)?$/i;
const commitId=/^[a-f0-9]{40}$/,digest=/^[a-f0-9]{64}$/;
const goalId=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;

// Changes HQ never puts on GitHub: they could alter what CI, Vercel, the database or this app
// itself does. The second list is the one that already keeps work away from open models.
const guarded=[/^\.github\//i,/(?:^|\/)vercel\.json$/i,/(?:^|\/)\.vercel/i,/^scripts\/vercel-ignore-build/i,/(?:^|\/)package\.json$/i,
 /(?:^|\/)(?:package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.ya?ml|bun\.lockb?|cargo\.lock)$/i,
 /(?:^|\/)middleware\.[cm]?[jt]sx?$/i,/^supabase\//i,/(?:^|\/)\.env/i,/^hq-mac\//i];
export const undeliverable=files=>files.filter(f=>guarded.some(p=>p.test(f))||sensitive(f));
// The same rule in words, for agents that plan work for later HQ jobs. A test holds it to the lists above.
export const cannotSend='An HQ job never sends a file to GitHub when its path contains any of these, anywhere in it: pay, invoice, billing, price, ledger, finance, tax, gst, hsn, voucher, refund, wallet, money, tally, account, credit, amount, cost, discount, inventory, stock, warehouse, purchase, sales, order, reconcile, receipt, return, auth, login, password, session, permission, role, token, secret, access, device, migration, schema, supabase, database. Nor anything under lib/server/, app/api/, .github/ or hq-mac/, package and lock files, or build settings. Such a step belongs to a Claude chat, whatever the step is about.';

// ---- What the plan says. Part of the digest both approvals cover.
// ready: '' when this Mac can open a pull request, else the reason it cannot.
export const keepReasons=['gh_missing','gh_not_signed_in','git_identity_missing','baseline_unprotected','sensitive_files'];
export const branchFor=(goal,n=1)=>'hq/job-'+goal.slice(0,8)+(n>1?'-'+n:'');
const keepWords={gh_missing:'the GitHub command line tool (gh) is not installed on this Mac',
 gh_not_signed_in:'the GitHub command line tool (gh) on this Mac is not signed in',
 git_identity_missing:'git on this Mac has no name and email set',
 baseline_unprotected:'this version of the code would let Vercel build the branch',
 sensitive_files:'the plan changes files HQ never sends to GitHub'};
export function deliveryPlan({goal,files,ready}){
 const reason=undeliverable(files).length?'sensitive_files':keepReasons.includes(ready)?ready:ready===''&&goalId.test(goal)?'':'gh_not_signed_in';
 return reason?{mode:'keep',reason,text:'Patches stay on this Mac: '+keepWords[reason]+'.'}
  :{mode:'draft_pull_request',repository:pullRequestRepository,base:pullRequestBase,branch:branchFor(goal),
   text:'When the result passes, this Mac opens a DRAFT pull request on GitHub: a new branch '+branchFor(goal)+' (or the same name with a number, if it is taken) against '+pullRequestBase+'. This job merges nothing. A founder does, or HQ when it is a small improvement HQ started itself and a founder allows that.'};
}
// The readiness a plan was made with, so an approved plan derives again to itself even when gh changed since.
export const plannedReady=plan=>plan?.delivery===undefined?undefined
 :plan.delivery?.mode==='draft_pull_request'||plan.delivery?.reason==='sensitive_files'?'':plan.delivery?.reason;
export const opensPullRequest=plan=>plan?.delivery?.mode==='draft_pull_request';

// ---- Running git and gh without a shell. Output is read here and never shown or sent.
export function run(bin,args,{cwd,env,input,signal,timeout=120000}={}){
 return new Promise(done=>{
  const out=[],err=[];let size=0;
  const child=spawn(bin,args,{cwd,env,signal,timeout,stdio:['pipe','pipe','pipe']});
  child.stdin.on('error',()=>{});child.stdin.end(input);
  child.stdout.on('data',d=>{if((size+=d.length)<16*1024*1024)out.push(d)});
  child.stderr.on('data',d=>{if(err.length<64)err.push(d)});
  child.on('error',()=>done({ok:false,out:'',err:''}));
  child.on('close',code=>done({code,ok:code===0&&size<16*1024*1024,out:Buffer.concat(out).toString('utf8'),err:Buffer.concat(err).toString('utf8').slice(0,8192)}));
 });
}
export const calm=['-c','core.hooksPath=/dev/null','-c','core.fsmonitor=false','-c','core.autocrlf=false'];
// Local steps read none of this Mac's git settings. Only fetch, ls-remote and push use its sign-in.
export const localEnv=env=>({HOME:env.HOME,PATH:env.PATH,LANG:'C',GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',GIT_TERMINAL_PROMPT:'0'});
export const netEnv=env=>({...env,LANG:'C',GIT_TERMINAL_PROMPT:'0',GIT_SSH_COMMAND:env.GIT_SSH_COMMAND||'ssh -oBatchMode=yes'});

// Vercel reads vercel.json from the pushed branch, which starts at the job's own commit. A
// commit from before hq/** was switched off there would be built, with preview settings.
export function protectedBaseline(text){try{return JSON.parse(text)?.git?.deploymentEnabled?.['hq/**']===false}catch{return false}}
function identityOf(repo,env){
 const one=key=>{const r=spawnSync('git',['-C',repo,'config','--get',key],{env:netEnv(env),encoding:'utf8',timeout:10000,stdio:['ignore','pipe','ignore']});return r.status===0?r.stdout.trim():''};
 const name=one('user.name'),email=one('user.email');
 return [name,email].every(x=>x&&x.length<=200&&!/[<>\x00-\x1f]/.test(x))?{name,email}:null;
}
// Can this Mac open a pull request for work that starts at this commit? '' or a reason. gh's own exit status only.
export function deliveryReady({repo,base,env,ghEnv}){
 const quiet={env:ghEnv,stdio:'ignore',timeout:20000};
 const version=spawnSync('gh',['--version'],quiet);
 if(version.error||version.status!==0)return 'gh_missing';
 if(spawnSync('gh',['auth','status','--hostname','github.com'],quiet).status!==0)return 'gh_not_signed_in';
 if(!identityOf(repo,env))return 'git_identity_missing';
 const file=spawnSync('git',['-C',repo,'show',base+':vercel.json'],{env:localEnv(env),encoding:'utf8',timeout:20000,maxBuffer:4*1024*1024,stdio:['ignore','pipe','ignore']});
 return commitId.test(base)&&file.status===0&&protectedBaseline(file.stdout)?'':'baseline_unprotected';
}

// ---- The words on GitHub. Text from a goal or an agent must not mention a person, link or
// close an issue, skip CI or add markup, in the pull request or in the commit message.
export const quiet=text=>String(text??'').replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi,'(link removed)').replace(/\bGH-(?=\d)/gi,'GH ').replace(/[@#`<>[\]\\|*]/g,' ').replace(/\s+/g,' ').trim();
const agentNames={codex:'Codex',claude:'Claude Code',gemini:'Gemini',cursor:'Cursor',local:'a local model',cloud:'an open model in the cloud'};
const agent=id=>Object.hasOwn(agentNames,id)?agentNames[id]:'an agent';
// open: what the reviewer still wanted changed in a document after its last correction.
export function pullRequestText({goal,title,plan,patches,tests,open=[],screen}){
 const say=(text,limit)=>quiet(screen(text,limit));
 const name=say(title,110)||'HQ job '+goal.slice(0,8);
 const asked=say(plan.prose,1500)||say(plan.goal,300);
 const tasks=plan.tasks.flatMap((t,k)=>{
  const p=patches.find(p=>p.files.length&&p.files.every(f=>t.files.includes(f)))||{};
  return ['### Task '+(k+1)+' · '+(say(t.component,100)||'component not named'),'',
   ...(say(t.instructions,600)?[say(t.instructions,600),'']:[]),
   '- Files: '+t.files.map(f=>'`'+f.replaceAll('`','')+'`').join(', '),
   '- Built by '+agent(p.builder||t.builder)+', reviewed by '+agent(p.reviewer||t.reviewer)+(t.backup&&p.builder===t.backup?'. '+agent(t.builder).replace(/^a/,'A')+' tried first and could not finish it':p.round?' after '+p.round+(p.round===1?' correction':' corrections'):''),
   '- Check: '+(say(t.checks,160)||'none named'),''];
 });
 const {cases=0,staticOnly=0}=tests||{},suites=Array.isArray(tests?.suites)?tests.suites:[];
 const body=['This draft was made by an HQ job. AI agents wrote the change, a different agent reviewed it, and no person has read it yet.','',
  '## What was asked','',asked||'The goal could not be shown here. Open the job in HQ.','',
  '## What changed','',...tasks,
  ...(open.length?['## Still open from the review','','The reviewer raised these after the last correction. Decide on them before merging.','',
   ...open.map(p=>'- '+(say(p.file,160)||'A file')+', line '+p.line+': '+(say(p.issue,480)||'not shown here')+' Suggested: '+(say(p.fix,480)||'not shown here')),'']:[]),
  '## Checked','','- '+cases+(cases===1?' example check':' example checks')+' passed on the combined patches.',
  ...(staticOnly?['- '+staticOnly+(staticOnly===1?' patch was':' patches were')+' checked only for form: how it behaves was not checked.']:[]),
  ...(suites.length?['- Repository tests passed on the combined patches: '+suites.map(n=>say(n,60)).join(', ')+'.']:[]),'',
  '## Not tested','','- Application integration untested: the app was not built or run with this change, and '+(suites.length?'only the repository tests named above were run.':'the repository\'s own tests were not run by the job.'),
  '- Vercel does not build this branch, so there is no preview.','- If `main` has moved, GitHub shows any conflicts. The job does not rebase.','',
  'HQ job: '+hqAddress+'/internal/control-room/map?area=work&job='+goal,'','🤖 Generated by Threadflo HQ',''].join('\n');
 return {title:'HQ: '+name,body,message:name+'\n\nHQ job '+goal+'\nBuilt by AI agents in an HQ job. Not yet read by a person.\n'};
}

class Kept extends Error{constructor(reason,detail=''){super(reason);this.reason=reason;this.detail=detail}}
const need=(ok,reason,detail)=>{if(!ok)throw new Kept(reason,detail)};
const kept=(reason,detail='')=>({state:'kept',reason,...(detail?{detail}:{})});

/**
 * Checks the saved patches again and opens the draft. Resolves to {state:'opened',url,branch,commit}
 * or {state:'kept',reason,detail?}; never rejects.
 * patches: [{file,sha256}] in receipt order. record: where the branch and commit are noted before the push.
 * remote: tests only. The origin address is checked either way.
 */
// may: for a part job (parts.mjs), its own rule for which files can leave. Every other job keeps the lists above.
export async function openDraft({repo,parent,record,goal,base,tree,files,patches,started=0,text,unsafe,env,ghEnv,signal,remote=null,may=null}){
 const refused=list=>may?list.filter(f=>!may(f)):undeliverable(list);
 let work='';
 try{
  need(goalId.test(goal)&&commitId.test(base)&&patches.length>0&&patches.length<=4&&files.length>0,'delivery_failed');
  const blocked=refused(files);
  need(!blocked.length,'sensitive_files',blocked.slice(0,4).join(', '));
  need(!unsafe(text.title)&&!unsafe(text.body)&&!unsafe(text.message),'private_text');
  const net=(...args)=>run('git',[...calm,...args],{cwd:repo,env:netEnv(env),signal});
  const pushes=(await net('remote','get-url','--push','--all','origin')).out.trim();
  need(originOk.test(pushes)&&originOk.test((await net('remote','get-url','origin')).out.trim()),'origin_mismatch');
  const url=remote||pushes;
  const who=identityOf(repo,env);
  need(who,'git_identity_missing');

  // A throwaway clone that borrows this checkout's objects. No files are checked out and nothing in it runs.
  work=mkdtempSync(join(parent,'deliver-'));
  const dest=join(work,'clone');
  need((await run('git',[...calm,'clone','--quiet','--shared','--no-checkout','--no-tags','--',repo,dest],{env:localEnv(env),signal})).ok,'delivery_failed');
  const git=(args,extra={})=>run('git',[...calm,'-C',dest,...args],{signal,...extra,env:{...localEnv(env),...extra.env}});
  const get=async(args,reason='delivery_failed',extra)=>{const r=await git(args,extra);need(r.ok,reason);return r.out};
  await get(['remote','remove','origin']);
  // Only work that starts from a commit already on main is pushed: a commit made on this Mac alone would go with it.
  const remoteGit=(...args)=>run('git',[...calm,'-C',dest,...args],{env:netEnv(env),signal});
  need((await remoteGit('fetch','--quiet','--no-tags',url,'+refs/heads/'+pullRequestBase+':refs/hq/base')).ok,'github_unreachable');
  need((await git(['merge-base','--is-ancestor',base,'refs/hq/base'])).ok,'baseline_not_on_main');
  need(protectedBaseline(await get(['show',base+':vercel.json'],'baseline_unprotected')),'baseline_unprotected');

  // The exact reviewed bytes, on the job's own starting commit.
  await get(['read-tree',base]);
  for(const p of patches){
   let bytes;
   try{const st=lstatSync(p.file);need(st.isFile()&&st.nlink===1&&st.size<=2*1024*1024,'patch_changed');bytes=readFileSync(p.file)}catch{throw new Kept('patch_changed')}
   need(digest.test(p.sha256)&&sha256(bytes)===p.sha256,'patch_changed');
   await get(['apply','--cached','--whitespace=error','-'],'patch_does_not_apply',{input:bytes});
  }
  const raw=(await get(['diff','--cached','--raw','--no-renames','--no-abbrev','-z',base])).split('\0').filter(Boolean);
  const changed=[];
  for(let i=0;i+1<raw.length;i+=2){
   need(/^:(?:000000|100644|100755) (?:000000|100644|100755) /.test(raw[i]),'files_differ');
   changed.push(raw[i+1]);
  }
  for(const f of changed)try{safePath(f)}catch{throw new Kept('sensitive_files')}
  need(!refused(changed).length,'sensitive_files',refused(changed).slice(0,4).join(', '));
  // Nothing outside the plan. A planned file an agent had no reason to change is fine.
  need(changed.length>0&&changed.every(f=>files.includes(f)),'files_differ');
  const added=(await get(['diff','--cached','--no-renames','--no-ext-diff','--no-textconv','--no-color','--text','--unified=0',base])).split('\n').filter(l=>l.startsWith('+')).join('\n');
  need(!unsafe(added)&&!unsafe(changed.join('\n')),'private_text');
  const made=(await get(['write-tree'])).trim();
  need(commitId.test(made)&&(!tree||made===tree),'patch_changed');
  // Same patches, person and date give the same commit, so a second try recognises its own branch.
  const date='@'+Math.max(0,Math.floor(started/1000))+' +0000';
  const commit=(await get(['commit-tree',made,'-p',base],'delivery_failed',{input:text.message,env:{GIT_AUTHOR_NAME:who.name,GIT_AUTHOR_EMAIL:who.email,
   GIT_COMMITTER_NAME:who.name,GIT_COMMITTER_EMAIL:who.email,GIT_AUTHOR_DATE:date,GIT_COMMITTER_DATE:date}})).trim();
  need(commitId.test(commit),'delivery_failed');

  // ---- GitHub.
  const api=(args,input)=>run('gh',['api','--hostname','github.com',...args],{cwd:work,env:ghEnv,input,signal,timeout:60000});
  const pulls='repos/'+pullRequestRepository+'/pulls';
  const ours=(p,branch)=>Number.isSafeInteger(p?.number)&&p.number>0&&p.head?.ref===branch&&p.head?.repo?.full_name?.toLowerCase()===pullRequestRepository.toLowerCase()&&p.base?.ref===pullRequestBase;
  // Any state: a pull request a founder closed is not opened a second time.
  const find=async branch=>{
   const r=await api(['--method','GET',pulls+'?state=all&per_page=20&head='+encodeURIComponent('Mady356:'+branch)]);
   let list;try{list=JSON.parse(r.out)}catch{}
   need(r.ok&&Array.isArray(list),'github_unreachable');
   return list.find(p=>ours(p,branch)&&typeof p.body==='string'&&p.body.includes(goal))||null;
  };
  const heads=async()=>{
   const r=await remoteGit('ls-remote','--heads',url,'refs/heads/'+branchFor(goal)+'*');
   need(r.ok,'github_unreachable');
   return new Map(r.out.split('\n').filter(Boolean).map(l=>{const [sha,ref]=l.split('\t');return [ref.replace('refs/heads/',''),sha]}));
  };
  const names=Array.from({length:9},(_,i)=>branchFor(goal,i+1));
  let saved=null;
  try{if(existsSync(record))saved=JSON.parse(readFileSync(record,'utf8'))}catch{}
  if(saved?.goal!==goal||!names.includes(saved?.branch))saved=null;
  const there=await heads();
  // What an earlier try left: the pull request itself, on any of this job's branches.
  for(const name of names)if(name===names[0]||there.has(name)||saved?.branch===name){
   const pr=await find(name);
   if(pr)return {state:'opened',url:pullRequestAddress(pr.number),branch:name,commit:commitId.test(pr.head.sha)?pr.head.sha:commit};
  }
  // Its branch without a pull request, but no longer the commit that was checked: a person worked on it.
  const mine=sha=>sha!==undefined&&(sha===commit||sha===saved?.commit);
  need(!saved||!there.has(saved.branch)||mine(there.get(saved.branch)),'branch_changed');
  const branch=names.find(name=>mine(there.get(name)))||names.find(name=>!there.has(name));
  need(branch,'branch_taken');
  const head=there.get(branch)||commit;
  write(record,{goal,branch,commit:head});
  if(!there.has(branch)){
   // One ref, created new. A plain push: git refuses it if the branch appeared meanwhile with other work.
   const pushed=await remoteGit('-c','push.followTags=false','push','--quiet','--no-verify','--no-follow-tags','--recurse-submodules=no',url,commit+':refs/heads/'+branch);
   need((await heads()).get(branch)===commit,pushed.ok?'branch_changed':'push_failed');
  }
  const opened=await api(['--method','POST',pulls,'--input','-'],JSON.stringify({title:text.title,head:branch,base:pullRequestBase,body:text.body,draft:true,maintainer_can_modify:false}));
  let pr;try{pr=JSON.parse(opened.out)}catch{}
  if(opened.ok&&ours(pr,branch))return {state:'opened',url:pullRequestAddress(pr.number),branch,commit:head};
  // The answer may have been lost after GitHub opened it.
  const found=await find(branch);
  if(found)return {state:'opened',url:pullRequestAddress(found.number),branch,commit:head};
  // Never a ready pull request instead of a draft.
  throw new Kept(/draft pull requests are not supported/i.test(opened.out+opened.err)?'drafts_not_supported':'pull_request_failed');
 }catch(e){return e instanceof Kept?kept(e.reason,e.detail&&!unsafe(e.detail)?e.detail.slice(0,200):''):kept('delivery_failed')}
 finally{if(work)rmSync(work,{recursive:true,force:true})}
}
