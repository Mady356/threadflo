// A local model as an HQ builder: Ollama on this Mac, driven through the Codex CLI
// so it keeps Codex's sandbox (workspace-write or read-only, no network for the
// commands it runs, ephemeral, the user's config ignored). Pure helpers and one
// loopback check, no side effects on import.
//
// Written against @openai/codex 0.179.0 (`codex exec --help` and the binary's
// own strings): `--oss` selects the open-source provider, `--local-provider
// ollama` picks Ollama, `-m` the model. The provider's address comes from the
// CODEX_OSS_BASE_URL environment variable (else http://localhost:<CODEX_OSS_PORT
// or 11434>/v1). Codex's --sandbox applies to the shell commands the model asks
// for, not to Codex's own request to the model, so the model is reached on
// loopback while those commands still have no network.
// Before a session Codex lists the models Ollama has (/api/tags) and PULLS the
// model if it is missing. The app checks /api/tags first and never starts Codex
// for a model that is not already pulled, so a job never downloads anything.
import {spawnSync} from 'node:child_process';

// A plain Ollama model tag, such as qwen2.5-coder:32b. Never a flag or a path.
export const modelTag=/^[a-z0-9][a-z0-9._:-]{0,63}$/;
export const defaultModel='qwen2.5-coder:32b';
export const validModel=value=>typeof value==='string'&&modelTag.test(value)&&!value.includes('..');
// Loopback only. The port can be moved for tests, never the host.
export function ollamaPort(env=process.env){
 const p=env.THREADFLO_HQ_OLLAMA_PORT;
 return typeof p==='string'&&/^[0-9]{2,5}$/.test(p)&&Number(p)>=1024&&Number(p)<=65535?Number(p):11434;
}
export const ollamaRoot=(env=process.env)=>'http://127.0.0.1:'+ollamaPort(env);
// The address Codex uses for the model: Ollama's OpenAI-compatible endpoint on loopback.
export const localEnv=(clean,env=process.env)=>({...clean,CODEX_OSS_BASE_URL:ollamaRoot(env)+'/v1'});

// Smaller limits for a task the local model builds, stated in the plan's limits
// and applied by the runner: one correction (not two) and 10 minutes per start (not 15).
// The same limits apply to an open model in the cloud (cloud.mjs).
export const localLimits={corrections:1,minutes:10};
export const openBuilders=['local','cloud'];
export const repairsFor=(builder,limit)=>openBuilders.includes(builder)?Math.min(limit,localLimits.corrections):limit;
// The backup: the subscription agent a plan names for a task an open model builds. It takes the task over when the open
// model cannot finish it: it starts again from the original files, and may correct its own draft once.
export const backupCorrections=1;
export const hasBackup=(task,limit)=>limit>0&&openBuilders.includes(task?.builder)&&typeof task.backup==='string';
/** The most agent starts one task may use: a build and a review, two more for each correction, and the same again for a backup. */
export const startsFor=(task,limit)=>2+2*repairsFor(task?.builder,limit)+(hasBackup(task,limit)?2+2*backupCorrections:0);
export const startMinutes=provider=>openBuilders.includes(provider)?localLimits.minutes:15;

// Every flag the app passes on the local path. `codex exec --help` must list all of them.
export const localFlags=['--oss','--local-provider','--ignore-user-config','--ephemeral','--sandbox','--disable','--json','--skip-git-repo-check','-m'];
const common=model=>{
 if(!validModel(model))throw Error('Invalid local model');
 return ['--ignore-user-config','--disable','hooks','--ephemeral','--oss','--local-provider','ollama','-m',model];
};
// build: edits the throwaway clone, its commands get no network. check: Verify,
// read only, in an empty temporary folder. There is no review or planning role:
// the local model never reviews and never plans.
export function localArgs(role,{model,result}){
 if(typeof result!=='string'||!result.startsWith('/'))throw Error('Invalid result path');
 if(role==='build')return ['exec',...common(model),'--sandbox','workspace-write','-c','sandbox_workspace_write.network_access=false','--json','-o',result,'-'];
 if(role==='check')return ['exec','--skip-git-repo-check',...common(model),'--sandbox','read-only','-o',result,'-'];
 throw Error('The local model only builds');
}

// The models Ollama has pulled, from GET /api/tags on loopback. Synchronous (a
// short child process) because the app's agent checks are synchronous. Only
// fixed text runs: the port is a number and the model is never sent.
const script=`const port=Number(process.env.PORT);
try{const r=await fetch('http://127.0.0.1:'+port+'/api/tags',{signal:AbortSignal.timeout(4000),redirect:'error'});
 if(!r.ok){console.log(JSON.stringify({error:'status'}));process.exit(0)}
 const text=await r.text();if(text.length>1000000){console.log(JSON.stringify({error:'large'}));process.exit(0)}
 const data=JSON.parse(text);const names=Array.isArray(data?.models)?data.models.flatMap(m=>[m?.name,m?.model]).filter(x=>typeof x==='string'):null;
 console.log(JSON.stringify(names?{names}:{error:'format'}));
}catch{console.log(JSON.stringify({error:'unreachable'}))}`;
export function ollamaModels(env=process.env){
 const r=spawnSync(process.execPath,['--input-type=module','-e',script],{env:{PATH:env.PATH||'/usr/bin:/bin',PORT:String(ollamaPort(env))},
  encoding:'utf8',timeout:8000,stdio:['ignore','pipe','ignore'],maxBuffer:2000000});
 try{const out=JSON.parse(String(r.stdout).trim().split('\n').at(-1));return Array.isArray(out.names)?{names:out.names}:{error:out.error||'unreachable'}}
 catch{return {error:'unreachable'}}
}
// A tag without ":" means ":latest", as Ollama names it.
export const pulled=(names,model)=>names.includes(model)||(!model.includes(':')&&names.includes(model+':latest'));
// '' when Ollama answers on loopback and has the model; else a reason for the menu.
export function localIssue(model,env=process.env){
 if(!validModel(model))return 'Choose a local model tag';
 const r=ollamaModels(env);
 if(r.error)return 'Ollama is not running on this Mac';
 return pulled(r.names,model)?'':'Model not pulled. Run: ollama pull '+model;
}

// Load the model into memory before a timed check. A 32B model can take a minute
// or more to load from disk on first use; Codex's own request would otherwise
// spend the check's whole time limit waiting. Ollama loads a model when it gets
// a generate request with no prompt. Loopback only; the model tag is validated.
const warm=`const port=Number(process.env.PORT);
try{const r=await fetch('http://127.0.0.1:'+port+'/api/generate',{method:'POST',headers:{'content-type':'application/json'},
 body:JSON.stringify({model:process.env.MODEL,keep_alive:'30m'}),signal:AbortSignal.timeout(Number(process.env.LIMIT)),redirect:'error'});
 await r.text();console.log(r.ok?'ok':'status')}catch{console.log('failed')}`;
export function warmModel(model,{env=process.env,limitMs=240000}={}){
 if(!validModel(model))return 'Choose a local model tag';
 const r=spawnSync(process.execPath,['--input-type=module','-e',warm],{env:{PATH:env.PATH||'/usr/bin:/bin',PORT:String(ollamaPort(env)),MODEL:model,LIMIT:String(limitMs)},
  encoding:'utf8',timeout:limitMs+5000,stdio:['ignore','pipe','ignore'],maxBuffer:100000});
 return String(r.stdout).trim().split('\n').at(-1)==='ok'?'':'Model did not load';
}
