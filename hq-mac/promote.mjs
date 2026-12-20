import {execFileSync,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createHash} from 'node:crypto';
import {readFileSync,chmodSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {Stop,write} from './handoff.mjs';
import {valid} from './sync.mjs';
import {git} from './discovery.mjs';
const need=(v,m)=>{if(!v)throw new Stop(m)};
const dockerEnv=()=>({PATH:process.env.PATH,HOME:process.env.HOME});
export function previewImage(repo,base){
 try{
  const context=execFileSync('docker',['context','inspect','--format','{{.Endpoints.docker.Host}}'],{env:dockerEnv(),timeout:5000,encoding:'utf8'}).trim();
  need(context.startsWith('unix://'),'Local Docker required.');
  const info=JSON.parse(execFileSync('docker',['image','inspect','threadflo-hq-base:'+base],{env:dockerEnv(),timeout:6000,encoding:'utf8'}))[0];
  need(info.Config.Labels['hq.base']===base&&/^sha256:[a-f0-9]{64}$/.test(info.Id),'Wrong preview base.');
  return info.Id;
 }catch{throw new Stop('Prepare the isolated Docker image for this exact commit with prepare-preview.sh or choose local merge.')}
}
async function runtime(args,timeout=15000){
 const r=await promisify(execFile)('docker',args,{env:dockerEnv(),timeout,maxBuffer:300000,encoding:'utf8'});
 return r.stdout.trim();
}
export async function deploy({image,id,paths,folder,guard,run=runtime,request=fetch,pause=n=>new Promise(r=>setTimeout(r,n))}){
 const label='threadflo-hq-'+id;
 let network,container;
 async function rollback(){
  if(container)await run(['rm','-f',container]).catch(()=>{});
  if(network)await run(['network','rm',network]).catch(()=>{});
 }
 try{
  await guard();
  network=await run(['network','create','--internal','--label','threadflo.loop='+id,label]);
  need(/^[a-f0-9]{64}$/.test(network),'Network did not start.');
  container=await run(['create','--name',label,'--label','threadflo.loop='+id,'--network',network,'--publish','127.0.0.1::3000','--cap-drop=ALL','--security-opt=no-new-privileges','--memory=4g','--cpus=2','--pids-limit=384','--user','node','--entrypoint','/bin/sh',image,'-ec','./node_modules/.bin/tsc --noEmit && ./node_modules/.bin/next build && exec ./node_modules/.bin/next start --hostname 0.0.0.0 --port 3000']);
  need(/^[a-f0-9]{64}$/.test(container),'Invalid container.');
  for(const path of paths)await run(['cp',join(folder,path),container+':/app/'+path]);
  await guard();await run(['start',container]);
  for(let i=0;i<120;i++){
   await guard();
   const state=JSON.parse(await run(['inspect',container]))[0];
   need(state.State.Running&&state.Image===image&&state.HostConfig.NetworkMode===network,'The preview build or isolation check failed.');
   const binding=state.NetworkSettings.Ports['3000/tcp']?.[0];
   if(binding?.HostIp==='127.0.0.1'&&Number(binding.HostPort)>=1024){
    const port=Number(binding.HostPort);
    try{
     const res=await request('http://127.0.0.1:'+port+'/',{redirect:'manual',signal:AbortSignal.timeout(1800)});
     await res.body?.cancel();
     const redirect=res.headers.get('location')||'';
     if(res.status===200||[301,302,303,307,308].includes(res.status)&&/^\/[^/]/.test(redirect))return {port,rollback};
    }catch{}
   }
   await pause(5000);
  }
  throw new Stop('Preview did not become healthy.');
 }catch(e){await rollback();throw new Stop(e instanceof Stop?e.message:'Preview failed. Inspect Docker and the saved candidate. No branch was promoted.')}
}
export async function promote({repo,root,m,paths,mode,image,guard}){
 need(valid(m.id)&&/^[0-9a-f]{40}$/.test(m.base)&&['merge','preview'].includes(mode)&&m.cases>0&&paths.length===m.files&&m.artifact==='candidate.patch','Invalid release evidence.');
 const folder=join(root,'candidate-'+m.id),dest=join(folder,'integration'),ref='refs/heads/hq/prepilot/'+m.id;
 const patch=readFileSync(join(folder,'candidate.patch'));
 need(createHash('sha256').update(patch).digest('hex')===m.sha256,'Digest mismatch. Hold candidate.');
 let preview;
 try{
  await guard();
  git(repo,['clone','--shared','--no-checkout','--quiet','--',repo,dest]);
  git(dest,['remote','remove','origin']);git(dest,['read-tree',m.base]);
  git(dest,['apply','--cached','--whitespace=error','-'],patch);
  const tree=git(dest,['write-tree']).trim();
  need(tree===m.tree,'Combined tree changed.');
  const diff=git(dest,['diff','--cached','--name-status','--no-renames',m.base]).trim().split('\n');
  need(diff.length===paths.length&&paths.every(p=>/^lib\/[a-zA-Z0-9_/-]+\.ts$/.test(p)&&diff.includes('M\t'+p)),'Outside release scope.');
  for(const p of paths){
   need(/^100644 blob/.test(git(dest,['ls-tree',tree,'--',p])),'Unexpected file type.');
   const added=git(dest,['diff','--cached','--unified=0',m.base,'--',p]).split('\n').filter(x=>/^\+[^+]/.test(x)).join('\n');
   need(!/\b(?:import|require|eval|Function\s*\(|fetch|process|globalThis|Deno|Bun|WebSocket|XMLHttpRequest|child_process|execSync|spawn|authorization|credentials?)\b|https?:\/\//.test(added),'New external capability or sensitive change. Review manually.');
   if(mode==='preview'){git(dest,['checkout-index','--',p]);chmodSync(join(dest,p),0o644)}
  }
  const commit=git(dest,['-c','user.name=Threadflo HQ','-c','user.email=hq@local.invalid','commit-tree',tree,'-p',m.base,'-m','Reviewed pre-pilot candidate '+m.id]).trim();
  git(dest,['update-ref','refs/heads/approved',commit]);
  if(mode==='preview'){
   need(image===previewImage(repo,m.base),'Preview image changed.');
   preview=await deploy({image,id:m.id,paths,folder:dest,guard});
  }
  await guard();
  git(repo,['fetch','--quiet','--no-tags','--no-write-fetch-head','--no-recurse-submodules','--',dest,'refs/heads/approved']);
  need(git(repo,['rev-parse',commit+'^{tree}']).trim()===tree,'Imported tree changed.');
  const result={commit,...(preview?{port:preview.port}:{})};
  write(join(folder,'promotion.json'),{...result,ref,base:m.base,tree,sha256:m.sha256});
  await guard();
  need(git(repo,['rev-parse','HEAD']).trim()===m.base,'Base moved.');
  git(repo,['update-ref',ref,commit,'0'.repeat(40)]);
  return result;
 }catch(e){
  await preview?.rollback();
  rmSync(join(folder,'promotion.json'),{force:true});
  throw new Stop(e instanceof Stop?e.message:'Isolated merge failed. Check the candidate and local branch.');
 }finally{rmSync(dest,{recursive:true,force:true})}
}
