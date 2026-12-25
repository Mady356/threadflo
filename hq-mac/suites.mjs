// Runs the repository tests a loop waits for (rounds.mjs). They execute code agents wrote, so on
// this Mac they run only inside sandbox-exec: no network, no other program, writes only in a
// throwaway clone and a temporary home, and nothing readable from the person's own files. If the
// sandbox cannot be used, or does not hold when tried, no test runs and the loop is refused.
import {spawn,spawnSync,execFileSync} from 'node:child_process';
import {existsSync,mkdirSync,mkdtempSync,readFileSync,realpathSync,rmSync,symlinkSync,writeFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {dirname,join} from 'node:path';
import {Stop} from './handoff.mjs';
import {loopLimits,runnerText,suiteNames} from './rounds.mjs';

export const suiteReasons=['sandbox_unavailable','loop_tests_unavailable','loop_dependencies'];
const sandbox='/usr/bin/sandbox-exec';
/** A test script of the pinned commit as node arguments, or null when it is anything but plain node runs of repository files. */
export function suiteCommands(script){
 if(typeof script!=='string'||script.length>4000)return null;
 const runs=script.trim().split(/\s+&&\s+/).map(part=>{
  const [bin,...rest]=part.trim().split(/\s+/),args=[];
  if(bin!=='node')return null;
  if(rest[0]==='--import'&&rest[1]==='tsx')args.push(...rest.splice(0,2));
  if(rest[0]==='--test')args.push(rest.shift(),'--test-reporter=tap');
  return rest.length&&rest.every(f=>/^(?:scripts|lib)\/[\w./-]+\.(?:[cm]?[jt]s)$/.test(f)&&!f.split('/').includes('..'))?[...args,...rest]:null;
 });
 return runs.length<=40&&runs.every(Boolean)?runs:null;
}
const show=(repo,base,file)=>execFileSync('git',['-c','core.hooksPath=/dev/null','-C',repo,'show',base+':'+file],{encoding:'utf8',timeout:20000,maxBuffer:32*1024*1024,stdio:['ignore','pipe','ignore'],
 env:{HOME:process.env.HOME,PATH:process.env.PATH,LANG:'C',GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null'}});
/** Whether the packages installed in the checkout are the ones the pinned commit names. Nothing is installed from here. */
export function dependenciesMatch(installed,locked){
 try{
  const have=JSON.parse(installed).packages,want=JSON.parse(locked).packages;
  return Object.entries(have).every(([k,p])=>p.link||want[k]?.version===p.version)&&
   Object.entries(want).every(([k,p])=>!k||p.link||p.optional||p.devOptional||p.peer||!k.startsWith('node_modules/')||have[k]?.version===p.version);
 }catch{return false}
}
// tsx compiles TypeScript with the esbuild program inside node_modules, which nothing here can change.
// The sandbox rules. Later rules win. Paths are JSON-quoted, which the profile language reads the same way.
export function sandboxProfile({node,work,home,modules,user}){
 const q=JSON.stringify,nodeRoot=dirname(dirname(node));
 for(const p of [node,work,home,modules,user])if(typeof p!=='string'||!/^\/[^\x00-\x1f"\\]+$/.test(p))throw new Stop('Unusual path. Repository tests were not started.');
 return ['(version 1)','(allow default)','(deny network*)','(deny appleevent-send)','(deny signal)','(allow signal (target self))',
  '(deny process-exec*)','(allow process-exec* (literal '+q(node)+') (regex #"^'+modules.replace(/[.*+?^${}()|[\]]/g,'\\$&')+'/(?:[^/]+/node_modules/)?@esbuild/[^/]+/bin/esbuild$"))',
  '(deny mach-lookup (global-name "com.apple.SecurityServer") (global-name "com.apple.securityd.xpc") (global-name "com.apple.secd") (global-name "com.apple.pasteboard.1") (global-name "com.apple.coreservices.launchservicesd"))',
  '(deny file-write*)','(allow file-write* (subpath '+q(work)+') (subpath '+q(home)+') (literal "/dev/null"))',
  '(deny file-read-data (subpath "/Users") (subpath "/Volumes") (subpath '+q(user)+'))',
  // Reading one's way down to an allowed folder needs only names and metadata, which stay readable.
  '(allow file-read-data (subpath '+q(work)+') (subpath '+q(home)+') (subpath '+q(modules)+') (literal '+q(node)+')'+(nodeRoot.split('/').length>3?' (subpath '+q(nodeRoot)+')':'')+')'].join('\n');
}
export function sandboxCommand(places,args){
 return {bin:sandbox,args:['-p',sandboxProfile(places),places.node,...args],
  // Nothing of the person's environment: no tokens, no proxy, no node options.
  env:{PATH:dirname(places.node),HOME:places.home,TMPDIR:places.home,LANG:'C',CI:'1'}};
}
// Tried before a founder is asked, and again before each run: every wall has to hold.
const probe=`const fs=require('node:fs'),net=require('node:net'),cp=require('node:child_process');
const [inside,outside,canary]=process.argv.slice(1);const no=f=>{try{f();return false}catch{return true}};
fs.writeFileSync(inside,'x');
const walls=no(()=>fs.writeFileSync(outside,'x'))&&no(()=>fs.readFileSync(canary))&&Boolean(cp.spawnSync('/usr/bin/true').error);
const s=net.connect(9,'127.0.0.1');s.on('connect',()=>process.exit(3));
s.on('error',e=>{if(walls&&['EPERM','EACCES'].includes(e.code)){console.log('sealed')}else process.exitCode=3});`;
/** command: tests only. The app always builds the sandboxed one. */
export function sealed({folder,modules,node=process.execPath,user=homedir(),command=sandboxCommand,platform=process.platform}){
 if(platform!=='darwin'||command===sandboxCommand&&!existsSync(sandbox))return false;
 let dir='';
 try{
  dir=realpathSync(mkdtempSync(join(folder,'sandbox-')));
  const work=join(dir,'work'),home=join(dir,'home'),canary=join(dir,'canary');
  mkdirSync(work,{mode:0o700});mkdirSync(home,{mode:0o700});writeFileSync(canary,'x',{mode:0o600});
  symlinkSync(realpathSync(modules),join(work,'node_modules'));
  const {bin,args,env}=command({node:realpathSync(node),work,home,modules:realpathSync(modules),user:realpathSync(user)},
   ['--import','tsx','-e',probe,'--',join(home,'ok'),join(dir,'outside'),canary]);
  const r=spawnSync(bin,args,{cwd:work,env,encoding:'utf8',timeout:30000,stdio:['ignore','pipe','ignore']});
  return r.status===0&&r.stdout.trim()==='sealed'&&existsSync(join(home,'ok'))&&!existsSync(join(dir,'outside'));
 }catch{return false}
 finally{if(dir)rmSync(dir,{recursive:true,force:true})}
}
/** '' when this Mac can run these tests for work that starts at this commit, or why not. No tests named: nothing to run. */
// source: where the pinned commit can be read, when it is not in the checkout itself (ship.mjs).
// allowed: the names this caller may run. A part job's come from the plan both approvals cover.
export function suitesReady({repo,source=repo,folder,base,names,check=sealed,allowed=n=>suiteNames.includes(n)}){
 if(!names.length)return '';
 try{
  const scripts=JSON.parse(show(source,base,'package.json')).scripts||{};
  if(!names.every(n=>allowed(n)&&Object.hasOwn(scripts,n)&&suiteCommands(scripts[n])))return 'loop_tests_unavailable';
 }catch{return 'loop_tests_unavailable'}
 try{if(!dependenciesMatch(readFileSync(join(repo,'node_modules/.package-lock.json'),'utf8'),show(source,base,'package-lock.json')))return 'loop_dependencies'}
 catch{return 'loop_dependencies'}
 return check({folder,modules:join(repo,'node_modules')})?'':'sandbox_unavailable';
}
export function once({bin,args,env,cwd,timeout,signal}){
 return new Promise(done=>{
  let out='',late=false,over=false;
  const child=spawn(bin,args,{cwd,env,detached:true,stdio:['ignore','pipe','pipe']});
  const kill=()=>{try{process.kill(-child.pid,'SIGKILL')}catch{}};
  const timer=setTimeout(()=>{late=true;kill()},timeout);
  if(signal?.aborted)kill();
  signal?.addEventListener('abort',kill,{once:true});
  // Keep the start, where the first failure is, and stop a test that floods.
  const take=part=>{if(out.length<262144)out+=part;else if(!over){over=true;kill()}};
  child.stdout.setEncoding('utf8').on('data',take);child.stderr.setEncoding('utf8').on('data',take);
  const end=code=>{clearTimeout(timer);signal?.removeEventListener('abort',kill);kill();done({code,out,late,over})};
  child.on('error',()=>end(null));child.on('close',end);
 });
}
/**
 * Runs the named tests in `work`, a clone that already holds the combined patches. The scripts are read from the pinned
 * commit, never from the clone. Resolves to {ok,results:[{name,ok}]} and on the first failure {suite,detail}.
 */
export async function runSuites({repo,source=repo,folder,work,base,names,signal,deadline=Infinity,command=sandboxCommand,check=sealed,node=process.execPath,user=homedir(),now=Date.now}){
 const why=suitesReady({repo,source,folder,base,names,check});
 if(why)throw new Stop(why==='sandbox_unavailable'?'The macOS sandbox is not available, so the repository tests were not run.':'The repository tests cannot run on this Mac any more.');
 const scripts=JSON.parse(show(source,base,'package.json')).scripts,modules=realpathSync(join(repo,'node_modules')),place=realpathSync(work),results=[];
 if(!existsSync(join(place,'node_modules')))symlinkSync(modules,join(place,'node_modules'));
 for(const name of names){
  const home=realpathSync(mkdtempSync(join(folder,'home-'))),limit=Math.min(now()+loopLimits.suiteMinutes*60000,deadline);
  try{
   for(const args of suiteCommands(scripts[name])){
    const r=await once({...command({node:realpathSync(node),work:place,home,modules,user:realpathSync(user)},args),cwd:place,timeout:Math.max(1000,limit-now()),signal});
    if(signal?.aborted)throw new Stop('Stopped while the repository tests ran.');
    if(r.code===0&&!r.late&&!r.over)continue;
    const detail=r.late?'The test did not finish in its '+loopLimits.suiteMinutes+' minutes.':r.over?'The test printed too much and was stopped.':runnerText(r.out,[place,home,modules,realpathSync(repo),realpathSync(user)]);
    return {ok:false,results:[...results,{name,ok:false}],suite:name,detail};
   }
   results.push({name,ok:true});
  }finally{rmSync(home,{recursive:true,force:true})}
 }
 return {ok:true,results};
}

// ---- The checks of a part job (parts.mjs): the plan's own list, after every step. Same sandbox, same clone with no
// remote. "types" is the TypeScript compiler from the installed packages. The scripts are the pinned commit's.
const tests=names=>names.filter(n=>n!=='types');
const aTest=n=>/^test:[a-z0-9:-]{1,60}$/.test(n);
export const partSuitesReady=({names,...rest})=>suitesReady({...rest,names:tests(names).length?tests(names):['none'],allowed:aTest});
/** '' when everything passed, else what failed, as text for the next try. */
export async function runPartChecks({repo,folder,work,base,names,signal,command=sandboxCommand,check=sealed,node=process.execPath,user=homedir()}){
 const why=partSuitesReady({repo,folder,base,names,check});
 if(why)throw new Stop(why==='sandbox_unavailable'?'The macOS sandbox is not available, so the checks were not run.':'The checks cannot run on this Mac any more.');
 const scripts=JSON.parse(show(repo,base,'package.json')).scripts,modules=realpathSync(join(repo,'node_modules')),place=realpathSync(work),link=join(place,'node_modules');
 const made=!existsSync(link);
 if(made)symlinkSync(modules,link);
 try{
  for(const name of names){
   const home=realpathSync(mkdtempSync(join(folder,'home-'))),until=Date.now()+loopLimits.suiteMinutes*60000;
   try{
    for(const args of name==='types'?[['--max-old-space-size=4096','node_modules/typescript/bin/tsc','--noEmit','--incremental','false']]:suiteCommands(scripts[name])){
     const r=await once({...command({node:realpathSync(node),work:place,home,modules,user:realpathSync(user)},args),cwd:place,timeout:Math.max(1000,until-Date.now()),signal});
     if(signal?.aborted)throw new Stop('Stopped while the checks ran.');
     if(r.code===0&&!r.late&&!r.over)continue;
     return name+' failed. '+(r.late?'It did not finish in '+loopLimits.suiteMinutes+' minutes.':r.over?'It printed too much and was stopped.':runnerText(r.out,[place,home,modules,realpathSync(repo),realpathSync(user)],2800)||'No readable output.');
    }
   }finally{rmSync(home,{recursive:true,force:true})}
  }
  return '';
 }finally{if(made)rmSync(link,{force:true})}
}
