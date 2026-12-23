// Moves this Mac's checkout to the exact commit an HQ job names, so nobody has to
// run git pull after every merge. HQ deploys itself from main, so a job's commit is
// usually newer than the checkout, and sometimes older (queued before a merge).
//
// It only moves between commits that are already on origin/main, and only when nothing
// can be lost: no uncommitted changes to tracked files and no commit that exists only
// here. It never pushes, merges, stashes or deletes, and no hook runs. Checking out is
// not running: the plan still needs both approvals before any agent starts.
import {spawn} from 'node:child_process';
import {existsSync,readFileSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
const sha=/^[a-f0-9]{40}$/;
const upstream='refs/remotes/origin/main';
export const followReasons=['baseline_not_on_main','checkout_changed','update_failed'];
function run(repo,args,{signal,timeout}){
 return new Promise(done=>{
  const child=spawn('git',['-c','core.hooksPath=/dev/null','-C',repo,...args],
   {env:{...process.env,GIT_TERMINAL_PROMPT:'0'},stdio:['ignore','pipe','ignore'],signal,timeout});
  let out='';
  child.stdout.on('data',d=>{if(out.length<65536)out+=d});
  child.on('error',()=>done({ok:false,out:''}));
  child.on('close',code=>done({ok:code===0,out:out.trim()}));
 });
}
/** Resolves to '' when the checkout is at `commit`, or to a reason code with the checkout left where it was. */
export async function follow({repo,commit,signal,timeout=120000}){
 if(!sha.test(commit))return 'baseline_not_on_main';
 const git=(...args)=>run(repo,args,{signal,timeout});
 const at=async()=>(await git('rev-parse','HEAD')).out;
 if(await at()===commit)return '';
 if(!(await git('fetch','--quiet','--no-tags','origin','+refs/heads/main:'+upstream)).ok)return 'update_failed';
 if(!(await git('merge-base','--is-ancestor',commit,upstream)).ok)return 'baseline_not_on_main';
 // A commit made here and not on main would drop off the branch: leave it alone.
 if(!(await git('merge-base','--is-ancestor','HEAD',upstream)).ok)return 'checkout_changed';
 // The app's own checkout holds the app. A folder on a branch without it is somebody's work: never move it.
 if(!(await git('cat-file','-e','HEAD:hq-mac/install.sh')).ok)return 'checkout_changed';
 const changes=await git('status','--porcelain','--untracked-files=no');
 if(!changes.ok||changes.out)return 'checkout_changed';
 // --keep refuses, and changes nothing, if a local file would be overwritten.
 if(!(await git('reset','--quiet','--keep',commit)).ok)return 'checkout_changed';
 return await at()===commit?'':'update_failed';
}
/** True when the installed app was built from different files than the checkout now has: run install.sh again. */
export function appBehind(installed,source){
 try{
  if(!existsSync(join(installed,'main.swift')))return false;
  return readdirSync(installed).filter(f=>f.endsWith('.mjs')||f==='main.swift')
   .some(f=>existsSync(join(source,f))&&!readFileSync(join(installed,f)).equals(readFileSync(join(source,f))));
 }catch{return false}
}
