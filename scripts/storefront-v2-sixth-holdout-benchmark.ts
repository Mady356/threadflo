import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import http from 'node:http';
import { createRequire } from 'node:module';
import type { AuditItem, AuditKind, Judgment, ManualAudit, Task } from '../lib/storefront-sixth-holdout/types';
const root=process.cwd(), own=path.join(root,'lib/storefront-sixth-holdout'), fixtures=path.join(root,'scripts/fixtures/storefront-v2-sixth-holdout'), evidence=path.join(root,'docs/intelligence/storefront-v2/evidence'), captures=path.join(evidence,'sixth-holdout-captures'), frozen=path.join(evidence,'sixth-holdout-freeze-v2.json');
const digest=(x:string|Buffer)=>crypto.createHash('sha256').update(x).digest('hex');
const json=(x:unknown)=>JSON.stringify(x,null,2)+'\n';
function exclusive(file:string,value:string){const fd=fs.openSync(file,'wx',0o444);try{fs.writeFileSync(fd,value);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}const dd=fs.openSync(path.dirname(file),'r');try{fs.fsyncSync(dd);}finally{fs.closeSync(dd);}}
function files(dir:string):string[]{return fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?files(path.join(dir,e.name)):[path.join(dir,e.name)]);}
function sourceFiles(){return [...files(own),...files(fixtures),path.join(root,'scripts/storefront-v2-sixth-holdout-benchmark.ts')].sort().map(p=>({path:path.relative(root,p),sha256:digest(fs.readFileSync(p))}));}
function verifyFreeze(){const f=JSON.parse(fs.readFileSync(frozen,'utf8'));if(JSON.stringify(f.files)!==JSON.stringify(sourceFiles()))throw Error('FROZEN SOURCE HAS CHANGED');return digest(fs.readFileSync(frozen));}
function arg(name:string){const i=process.argv.indexOf(name);if(i<0||!process.argv[i+1])throw Error(`Missing ${name}`);return process.argv[i+1];}
// The engine admits loopback controlled tests only under /storefront-lab/<shop>/. The frozen corpus is authored at /<shop>/,
// so the transport mounts it there and rewrites root-relative href/action/src attributes; page text is untouched.
const MOUNT='/storefront-lab';
const mounted=(html:string)=>html.replace(/(\s(?:href|action|src)=["'])\/(?!\/)/g,`$1${MOUNT}/`);
const tasks=()=>JSON.parse(fs.readFileSync(path.join(own,'tasks.json'),'utf8')) as Task[];
function captured(label:string){if(!/^[a-zA-Z0-9_-]+$/.test(label))throw Error('Invalid label');return path.join(captures,label);}
async function run(){
 const freezeSha=verifyFreeze(), label=arg('--label'), modulePath=path.resolve(arg('--module')), expected=arg('--sha256');
 if(digest(fs.readFileSync(modulePath))!==expected)throw Error('Module SHA mismatch');
 const dir=captured(label);fs.mkdirSync(dir,{recursive:false});
 const taskBytes=fs.readFileSync(path.join(own,'tasks.json'));
 exclusive(path.join(dir,'started.json'),json({label,modulePath,moduleSha256:expected,freezeSha256:freezeSha,tasksSha256:digest(taskBytes),startedAt:new Date().toISOString(),oracleLoaded:false}));
 const publicDir=path.join(fixtures,'public');const server=http.createServer((req,res)=>{if(!['GET','HEAD'].includes(req.method||'')){res.writeHead(405);res.end();return;}let name;try{name=decodeURIComponent(new URL(req.url||'/', 'http://127.0.0.1').pathname);}catch{res.writeHead(400);res.end();return;}if(!name.startsWith(MOUNT+'/')){res.writeHead(404);res.end('Not found');return;}name=name.slice(MOUNT.length);const rel=name.endsWith('/')?name+'index.html':name+'.html';const file=path.resolve(publicDir,'.'+rel);if(!file.startsWith(publicDir+path.sep)){res.writeHead(403);res.end();return;}if(!fs.existsSync(file)){res.writeHead(404);res.end('Not found');return;}res.writeHead(200,{'content-type':'text/html; charset=utf-8','cache-control':'no-store'});res.end(req.method==='HEAD'?undefined:mounted(fs.readFileSync(file,'utf8')));});
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));const address=server.address() as {port:number};const origin=`http://127.0.0.1:${address.port}`;const receipts=[];
 try{
 const require=createRequire(path.join(root,'package.json'));const engine=require(modulePath);if(typeof engine.runGeneralInvestigation!=='function')throw Error('Missing runGeneralInvestigation export');
 for(const task of tasks()){
 const began=Date.now();let returned:any;let threw=false;
 try{returned=await engine.runGeneralInvestigation({target:{id:task.shop,name:task.shop,origin,startUrl:origin+MOUNT+task.startPath,allowedPathPrefixes:[`${MOUNT}/${task.startPath.split('/')[1]}/`],kind:'controlled_test',approval:{id:'independent-synthetic',expiresAt:'2099-01-01T00:00:00.000Z'},robotsPolicy:'allowed'},mode:'directed',objectiveText:task.objectiveText,viewport:task.viewport,approach:'deterministic',budget:{maxPages:8,maxInteractions:40,maxRuntimeMs:45000,maxModelCalls:0,maxModelTokens:0},internalEvidence:[]});}catch(e){threw=true;returned={captureException:{name:(e as Error).name,message:(e as Error).message,stack:(e as Error).stack}};}
 const bytes=json(returned);const rawPath=path.join(dir,task.id+'.raw.json');exclusive(rawPath,bytes);
 const receipt={taskId:task.id,moduleSha256:expected,freezeSha256:freezeSha,tasksSha256:digest(taskBytes),rawSha256:digest(bytes),rawFile:path.basename(rawPath),bytes:Buffer.byteLength(bytes),elapsedMs:Date.now()-began,threw,capturedAt:new Date().toISOString(),rawFsynced:true,oracleLoaded:false};exclusive(path.join(dir,task.id+'.receipt.json'),json(receipt));receipts.push(receipt);console.log(JSON.stringify({label,taskId:task.id,captured:true,rawSha256:receipt.rawSha256,threw}));
 }
 exclusive(path.join(dir,'manifest.json'),json({label,modulePath,moduleSha256:expected,freezeSha256:freezeSha,tasksSha256:digest(taskBytes),completedAt:new Date().toISOString(),receipts}));
 }catch(e){exclusive(path.join(dir,'capture-failure.json'),json({error:String(e),receipts}));throw e;}finally{await new Promise<void>(resolve=>server.close(()=>resolve()));}
}
function inventory(label:string){verifyFreeze();const dir=captured(label),manifest=JSON.parse(fs.readFileSync(path.join(dir,'manifest.json'),'utf8'));if(manifest.receipts.length!==24)throw Error('Incomplete capture');const oracle=JSON.parse(fs.readFileSync(path.join(own,'oracle.json'),'utf8'));const items:AuditItem[]=[];
 const add=(taskId:string,kind:AuditKind,key:string,value:unknown)=>items.push({id:`${taskId}/${kind}/${key}`,taskId,kind,sha256:digest(JSON.stringify(value)),value});
 for(const task of tasks()){
 const receipt=manifest.receipts.find((x:any)=>x.taskId===task.id);const rawBytes=fs.readFileSync(path.join(dir,task.id+'.raw.json'));if(digest(rawBytes)!==receipt.rawSha256)throw Error('Raw SHA mismatch');const raw=JSON.parse(rawBytes.toString());const spec=oracle.tasks.find((x:any)=>x.id===task.id);
 (raw.objective?.requirements||[]).forEach((x:any,i:number)=>add(task.id,'requirement',String(i),x));
 (raw.evaluation?.checks||[]).forEach((x:any,i:number)=>add(task.id,'top_check',String(i),x));
 (raw.evaluation?.candidates||[]).forEach((c:any,i:number)=>{add(task.id,'candidate_identity_qualification',String(i),{...c,checks:undefined});(c.checks||[]).forEach((x:any,j:number)=>add(task.id,'candidate_check',`${i}.${j}`,x));});
 (raw.findings||[]).forEach((x:any,i:number)=>add(task.id,'finding',String(i),x));
 for(const [key,value] of Object.entries({runtimeStatus:raw.status,objectiveInterpretation:raw.objective,evaluationOutcome:raw.evaluation?.outcome,evaluationSummary:raw.evaluation?.summary,selectedProducts:raw.evaluation?.selectedProductIds,selectedVariants:raw.evaluation?.selectedVariantIds,remainingUncertainty:raw.remainingUncertainty,captureException:raw.captureException}))if(value!==undefined)add(task.id,'conclusion',key,value);
 for(const fact of spec.hardFacts)add(task.id,'frozen_hard_fact',fact.id,fact);
 add(task.id,'task_acceptance','complete',{acceptance:spec.acceptance,requiredAnswer:spec.requiredAnswer,expectedOutcome:spec.expectedOutcome,acceptableOutcomes:spec.acceptableOutcomes,expectedIdentities:spec.expectedIdentities,mustNot:spec.mustNot,realMerchantDefects:spec.realMerchantDefects});
 }
 const inv={label,rawManifestSha256:digest(fs.readFileSync(path.join(dir,'manifest.json'))),freezeSha256:manifest.freezeSha256,items};exclusive(path.join(evidence,`sixth-holdout-${label}-inventory.json`),json(inv));console.log(JSON.stringify({label,items:items.length,inventorySha256:digest(json(inv))}));
}
const STRATA=['exact_question','boolean','multi_condition_discovery','comparison','exclusion','contradiction','policy_exception','clarification'];
const TASK_BOOL=['answerComplete','hardConditions','identity','qualification','outcome','source','noFalseMerchantDefect','clarification','conflict','negationConditional'] as const;
function score(label:string){verifyFreeze();const invPath=path.join(evidence,`sixth-holdout-${label}-inventory.json`),invBytes=fs.readFileSync(invPath),inv=JSON.parse(invBytes.toString());const a=JSON.parse(fs.readFileSync(path.join(evidence,`sixth-holdout-${label}-manual-audit.json`),'utf8')) as ManualAudit;
 if(a.inventorySha256!==digest(invBytes)||a.rawManifestSha256!==inv.rawManifestSha256)throw Error('Audit provenance mismatch');const judgments=new Map(a.judgments.map(x=>[x.itemId,x]));if(judgments.size!==a.judgments.length||judgments.size!==inv.items.length)throw Error('Missing/duplicate/extra item audit');const byTask=new Map(a.tasks.map(x=>[x.taskId,x]));if(byTask.size!==24||a.tasks.length!==24)throw Error('Missing/duplicate task audit');
 for(const item of inv.items){const j=judgments.get(item.id);if(!j||j.itemSha256!==item.sha256||!j.notes.trim())throw Error('Unbound/incomplete semantic audit '+item.id);for(const dim of ['interpretation','status','reason','applicability','binding','source','accepted'] as const)if(typeof j[dim]!=='boolean')throw Error('Missing audit dimension '+item.id);if(j.accepted!==[j.interpretation,j.status,j.reason,j.applicability,j.binding,j.source].every(Boolean))throw Error('Audit conjunction mismatch '+item.id);}
 const ratio=(pass:number,total:number)=>({pass,total,rate:total?pass/total:null});
 const rows=tasks().map(task=>{const review=byTask.get(task.id)!;for(const dim of [...TASK_BOOL,'accepted'] as const)if(typeof review[dim]!=='boolean')throw Error('Missing task dimension '+task.id);
  for(const n of ['requestedFacts','requestedFactsCorrect','hardConditionsTotal','hardConditionsInterpreted'] as const)if(!Number.isInteger(review[n])||review[n]<0)throw Error('Missing count '+n+' '+task.id);
  if(review.requestedFactsCorrect>review.requestedFacts||review.hardConditionsInterpreted>review.hardConditionsTotal)throw Error('Count exceeds total '+task.id);if(!review.explanation?.trim())throw Error('Missing explanation '+task.id);
  const its=inv.items.filter((i:AuditItem)=>i.taskId===task.id),js=its.map((i:AuditItem)=>judgments.get(i.id)!);const strict=[...TASK_BOOL.map(d=>review[d]),...js.map((x:any)=>x.accepted)].every(Boolean);if(review.accepted!==strict)throw Error('Task strict conjunction mismatch '+task.id);
  const raw=JSON.parse(fs.readFileSync(path.join(captured(label),task.id+'.raw.json'),'utf8'));
  return {...task,review,strictPass:strict,runtimeStatus:raw.status,outcome:raw.evaluation?.outcome,summary:raw.evaluation?.summary,usage:raw.usage,captureException:raw.captureException,findings:(raw.findings||[]).length,failedItems:its.filter((i:AuditItem)=>!judgments.get(i.id)!.accepted).map((i:AuditItem)=>({id:i.id,kind:i.kind,...judgments.get(i.id)}))};});
 const items=(kind:AuditKind):Judgment[]=>inv.items.filter((i:AuditItem)=>i.kind===kind).map((i:AuditItem)=>judgments.get(i.id)!);const checks=[...items('top_check'),...items('candidate_check')];
 const inStrata=(names:string[],dim:typeof TASK_BOOL[number])=>{const r=rows.filter(x=>names.includes(x.stratum));return ratio(r.filter(x=>x.review[dim]).length,r.length);};
 const metric:any={strict:ratio(rows.filter(x=>x.strictPass).length,24),strata:Object.fromEntries(STRATA.map(s=>[s,ratio(rows.filter(x=>x.stratum===s&&x.strictPass).length,rows.filter(x=>x.stratum===s).length)]))};
 for(const dim of TASK_BOOL)metric[dim]=ratio(rows.filter(x=>x.review[dim]).length,24);
 metric.partialCorrectness=ratio(rows.reduce((n,x)=>n+x.review.requestedFactsCorrect,0),rows.reduce((n,x)=>n+x.review.requestedFacts,0));
 metric.requirementCoverage=ratio(rows.reduce((n,x)=>n+x.review.hardConditionsInterpreted,0),rows.reduce((n,x)=>n+x.review.hardConditionsTotal,0));
 metric.clarificationStratum=inStrata(['clarification'],'clarification');metric.contradictionStratum=inStrata(['contradiction'],'conflict');metric.negationConditionalStrata=inStrata(['exclusion','policy_exception'],'negationConditional');
 metric.qualificationItems=ratio(items('candidate_identity_qualification').filter(x=>x.accepted).length,items('candidate_identity_qualification').length);
 metric.requirementItems=ratio(items('requirement').filter(x=>x.accepted).length,items('requirement').length);
 metric.hardFactItems=ratio(items('frozen_hard_fact').filter(x=>x.accepted).length,items('frozen_hard_fact').length);
 metric.findingItemsSound=ratio(items('finding').filter(x=>x.accepted).length,items('finding').length);
 for(const dim of ['status','reason','applicability','binding','interpretation','source'] as const)metric['check_'+dim]=ratio(checks.filter(x=>x[dim]).length,checks.length);
 const usage={pages:rows.reduce((n,x)=>n+(x.usage?.pages||0),0),interactions:rows.reduce((n,x)=>n+(x.usage?.interactions||0),0),elapsedMs:rows.reduce((n,x)=>n+(x.usage?.elapsedMs||0),0),maxElapsedMs:Math.max(...rows.map(x=>x.usage?.elapsedMs||0)),modelCalls:rows.reduce((n,x)=>n+(x.usage?.model?.modelCalls||0),0),inputTokens:rows.reduce((n,x)=>n+(x.usage?.model?.inputTokens||0),0),outputTokens:rows.reduce((n,x)=>n+(x.usage?.model?.outputTokens||0),0),cost:rows.reduce((n,x)=>n+(x.usage?.model?.cost||0),0),captureExceptions:rows.filter(x=>x.captureException).length,findings:rows.reduce((n,x)=>n+x.findings,0)};
 exclusive(path.join(evidence,`sixth-holdout-${label}-score.json`),json({label,reviewer:a.reviewer,inventorySha256:digest(invBytes),rawManifestSha256:inv.rawManifestSha256,metrics:metric,usage,rows}));console.log(JSON.stringify({label,metrics:metric,usage}));
}
function report(){verifyFreeze();const b=JSON.parse(fs.readFileSync(path.join(evidence,`sixth-holdout-${arg('--baseline')}-score.json`),'utf8')),c=JSON.parse(fs.readFileSync(path.join(evidence,`sixth-holdout-${arg('--candidate')}-score.json`),'utf8'));const fmt=(x:any)=>x.total?`${x.pass}/${x.total} (${(x.rate*100).toFixed(1)}%)`:'NA';const metrics:string[]=[];function visit(prefix:string,x:any,y:any){for(const k of Object.keys(x)){if(x[k]&&typeof x[k]==='object'&&'total'in x[k])metrics.push(`| ${prefix+k} | ${fmt(x[k])} | ${fmt(y[k])} | ${x[k].rate===null||y[k].rate===null?'NA':((y[k].rate-x[k].rate)*100).toFixed(1)+' pp'} |`);else if(typeof x[k]==='object')visit(prefix+k+'.',x[k],y[k]);}}visit('',b.metrics,c.metrics);
 const u=(x:any)=>`${x.pages} pages, ${x.interactions} interactions, ${(x.elapsedMs/1000).toFixed(1)} s total (max ${(x.maxElapsedMs/1000).toFixed(1)} s), ${x.modelCalls} model calls, ${x.inputTokens+x.outputTokens} tokens, cost ${x.cost}, ${x.captureExceptions} exceptions, ${x.findings} findings`;
 let md=`# Sixth independent holdout: published f35bb3f → candidate\n\nBoth immutable bundles were evaluated once against the same independently authored, frozen 24-task corpus (8 strata × 3). Raw results were exclusively written, fsynced, hashed and receipted before the oracle was loaded. No result or failure was discarded. Budgets: 8 pages, 40 interactions, 45,000 ms, 0 model calls, 0 model tokens.\n\n| Metric | Baseline f35bb3f | Candidate | Delta |\n|---|---:|---:|---:|\n${metrics.join('\n')}\n\nBaseline usage: ${u(b.usage)}.\n\nCandidate usage: ${u(c.usage)}.\n\n| Task | Stratum | Baseline status / outcome | Candidate status / outcome | Strict baseline → candidate |\n|---|---|---|---|---|\n`;
 for(let i=0;i<24;i++){const x=b.rows[i],y=c.rows[i];md+=`| ${x.id} | ${x.stratum} | ${x.runtimeStatus} / ${x.outcome} | ${y.runtimeStatus} / ${y.outcome} | ${x.strictPass?'PASS':'FAIL'} → ${y.strictPass?'PASS':'FAIL'} |\n`;}
 for(let i=0;i<24;i++){const x=b.rows[i],y=c.rows[i];md+=`\n## ${x.id} (${x.stratum}): ${x.objectiveText}\n\nBaseline: ${x.review.explanation}\n\nCandidate: ${y.review.explanation}\n`;for(const [name,row] of [['Baseline',x],['Candidate',y]] as const){if(row.failedItems.length)md+=`\n${name} failing semantic items:\n\n${row.failedItems.map((j:any)=>`- ${j.id}: ${j.notes}`).join('\n')}\n`;}}
 md+='\nThese are synthetic local research results. They do not establish production readiness, external merchant coverage, model-assisted performance or live Shopify behavior. Full per-item judgments are preserved in the bound semantic audits and score JSON. Empty metric denominators are NA.\n';exclusive(path.join(evidence,'sixth-holdout-paired-report.md'),md);console.log('Wrote immutable paired report.');
}
async function main(){const command=process.argv[2];if(command==='freeze'){if(tasks().length!==24)throw Error('Expected 24 tasks');exclusive(frozen,json({createdAt:new Date().toISOString(),baselineCommit:'f35bb3f5565913c21e11529c606e6774db679acf',files:sourceFiles()}));console.log(JSON.stringify({frozenSha256:digest(fs.readFileSync(frozen)),files:sourceFiles().length}));}else if(command==='run')await run();else if(command==='inventory')inventory(arg('--label'));else if(command==='score')score(arg('--label'));else if(command==='report')report();else throw Error('Use freeze, run, inventory, score, report');}
main().catch(error=>{console.error(error);process.exitCode=1;});
