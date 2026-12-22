// One steward check, as its own short-lived process (agents.mjs runSteward).
// Working directory: a throwaway clone of the job's commit with no remote.
// stdin: {agent, repo, base, ranAt, history}. stdout: one JSON line, either
// {report} in the short shape steward.mjs builds, or {error, reason}.
// It imports the check's code from the clone, never from the network, and
// writes nothing inside the clone. The two GitHub checks call gh through
// scripts/hq-agents/snapshot-github.mjs, which allows REST GET requests only.
import * as nodeModule from 'node:module';
import {resolve,load as loadHook} from './steward-hooks.mjs';
import {execFile,execFileSync} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync,statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {compactEvaluations,compactRelease,compactStacks,compactTriage,hqComparison,releaseSnapshot,stewards} from './steward.mjs';
// Node 22.15 and newer take the hooks in this thread; 22.13 loads them the older way.
if(typeof nodeModule.registerHooks==='function')nodeModule.registerHooks({resolve,load:loadHook});
else nodeModule.register('./steward-hooks.mjs',import.meta.url);
const root=process.cwd();
const load=path=>import(pathToFileURL(join(root,path)).href);
const out=value=>new Promise(done=>process.stdout.write(JSON.stringify(value)+'\n',()=>done()));
class Failed extends Error{constructor(reason,detail=''){super(reason);this.reason=reason;this.detail=detail}}

async function github(){
 const {ghGet}=await load('scripts/hq-agents/snapshot-github.mjs');
 let calls=0;
 // Every GitHub read of this job goes through here: bounded, and GET only (ghGet refuses anything else).
 return path=>{if(++calls>600)throw Error('gh_call_limit');return ghGet(path)};
}
const checks={
 async 'release-steward'({repo,base,ranAt}){
  const api=await github();
  let snapshot;
  try{snapshot=await releaseSnapshot({api,repo,now:ranAt})}catch{throw new Failed('github_read_failed')}
  const {analyzeRelease}=await load('lib/living-map/agents/release-steward/steward.ts');
  const hq=await hqComparison({api,repo,base,main:snapshot.main.sha});
  return compactRelease(analyzeRelease(snapshot),snapshot,{base,hq});
 },
 async 'stack-librarian'({repo,ranAt}){
  const api=await github();
  const {buildSnapshot}=await load('scripts/hq-agents/snapshot-github.mjs');
  let snapshot;
  try{snapshot=await buildSnapshot({api,repo,now:()=>ranAt,limit:40})}catch{throw new Failed('github_read_failed')}
  const {analyzeStacks}=await load('lib/living-map/agents/stack-librarian/librarian.ts');
  return compactStacks(analyzeStacks(snapshot,null),snapshot);
 },
 async 'findings-triage'(){
  const [{triageFindings},{RESOLUTION_CHECKS},{ENGINEERING_CAPABILITIES}]=await Promise.all([load('lib/living-map/agents/findings-triage/triage.ts'),
   load('lib/living-map/agents/findings-triage/resolution-checks.ts'),load('lib/living-map/engineering-registry.ts')]);
  const files=execFileSync('git',['-C',root,'ls-files','-z','--cached'],{encoding:'utf8',stdio:['ignore','pipe','ignore'],maxBuffer:64*1024*1024}).split('\0').filter(Boolean);
  const read=path=>{try{const full=join(root,path);return statSync(full).size>4*1024*1024?null:readFileSync(full,'utf8')}catch{return null}};
  const backlog=JSON.parse(readFileSync(join(root,'docs/architecture/engineering-backlog.json'),'utf8'));
  return compactTriage(triageFindings({backlog,capabilities:ENGINEERING_CAPABILITIES,repo:{files,read},resolutionChecks:RESOLUTION_CHECKS}));
 },
 async 'evaluation-steward'({base,ranAt,history}){
  const [{EVALUATIONS,resolveCommand},{stewardRun}]=await Promise.all([load('lib/living-map/agents/evaluation-steward/registry.ts'),load('lib/living-map/agents/evaluation-steward/steward.ts')]);
  const runs=[];
  for(const evaluation of EVALUATIONS.slice(0,4))for(const adapter of evaluation.adapters.slice(0,2)){
   // The scoring script writes its report outside the clone, in a folder removed straight after.
   const dir=mkdtempSync(join(tmpdir(),'hq-steward-'));
   let result;
   try{
    const [cmd,...rest]=resolveCommand(evaluation,{adapter:adapter.value,report:join(dir,'report.json')});
    // Registered commands are local Node scripts, run without a shell, by this same Node.
    if(cmd!=='node')throw Error('not a node script');
    await new Promise((done,fail)=>execFile(process.execPath,rest,{cwd:root,timeout:120000,maxBuffer:8*1024*1024},error=>error?fail(error):done()));
    result=stewardRun({evaluation,adapter:adapter.value,report:JSON.parse(readFileSync(join(dir,'report.json'),'utf8')),historyText:history.join('\n'),sha:base,recordedAt:ranAt});
   }catch{result={failed:'its scoring script did not finish'}}
   finally{rmSync(dir,{recursive:true,force:true})}
   runs.push({evaluation:evaluation.id,adapter:adapter.value,role:adapter.role,result});
  }
  if(!runs.length)throw new Failed('report_rejected','No evaluation is registered at this commit');
  return compactEvaluations(runs);
 }};

let input='';
process.stdin.setEncoding('utf8').on('data',part=>{if(input.length<200000)input+=part}).on('end',async()=>{
 try{
  const request=JSON.parse(input);
  if(!Object.hasOwn(stewards,request.agent)||!Object.hasOwn(checks,request.agent))throw new Failed('packet_invalid');
  await out({report:await checks[request.agent]({...request,history:Array.isArray(request.history)?request.history:[]})});
 }catch(e){
  // No message text from a failure leaves this process: only a reason code.
  await out({error:e instanceof Failed&&e.detail?e.detail:'The check did not finish',reason:e instanceof Failed?e.reason:'steward_failed'});
  process.exitCode=1;
 }
});
