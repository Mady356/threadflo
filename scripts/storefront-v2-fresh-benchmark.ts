/** Fresh holdout: public task -> unmodified investigator; expected is opened only after raw persistence/hash. */
import { createServer } from 'node:http';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { freshResponse, freshStores, type FreshProduct, type FreshVariant } from '../lib/storefront-holdout/fixtures';
import type { GeneralInvestigation, Requirement, CandidateEvaluation } from '../lib/intelligence/storefront-v2/types';
const cwd=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const fixtureDir=path.join(cwd,'scripts/fixtures/storefront-v2-fresh');
const outputDir=path.join(cwd,'docs/intelligence/storefront-v2/evidence');
const digest=(s:string|Buffer)=>createHash('sha256').update(s).digest('hex');
const norm=(v:unknown)=>String(v??'').normalize('NFKC').toLowerCase().replace(/[–—]/g,'-').replace(/\s+/g,' ').trim();
const args=process.argv.slice(2);
const label=(args.find(x=>x.startsWith('--label='))?.slice(8)??'').replace(/[^a-z0-9-]/g,'');
if(!label)throw Error('Supply --label=baseline or --label=final');
const out=(suffix:string)=>path.join(outputDir,`fresh-${label}-${suffix}`);
type Task={id:string;store:string;startPath:string;objective:string};
type Atom={label:string;kinds:string[];pattern?:string;values?:number[];operators?:string[]};
type Expected={id:string;outcomes:string[];atoms:Atom[];allowedQualifyingVariants:string[]|null;requiredVariantAny:string[];quoteGroups:string[][];answerPattern?:string;notes:string;rejectedSatisfied:Record<string,string[]>};
type Raw={task:Task;result?:GeneralInvestigation;error?:string;elapsedMs:number};
function matches(r:Requirement,a:Atom){
 if(!a.kinds.includes(r.kind))return false;
 if(a.operators&&!a.operators.includes(r.operator))return false;
 const blob=norm([r.key,r.value,r.sourceText,r.context?.measurementKey].flat().join(' '));
 if(a.pattern&&!new RegExp(a.pattern,'i').test(blob))return false;
 if(a.values){const nums=[r.value,r.maxValue,r.context?.referenceValue].flat().filter(x=>typeof x==='number') as number[];if(!a.values.some(x=>nums.some(n=>n===x||(r.kind==='price'&&n===x*100))))return false;}
 return true;
}
function resolve(c:CandidateEvaluation,r:GeneralInvestigation):{product?:FreshProduct;variant?:FreshVariant;reason:string}{
 const store=freshStores.find(s=>s.slug===r.target.id);const observed=r.knowledge.products.find(p=>p.id===c.productId);
 const p=store?.products.find(p=>norm(p.name)===norm(c.name)||norm(p.name)===norm(observed?.name)||observed?.url.includes(`/products/${p.slug}`));
 if(!p)return{reason:'unmapped product'};
 const ov=observed?.variants.find(v=>v.id===c.variantId);
 const direct=p.variants.find(v=>v.sku===c.variantId||v.sku===ov?.id||norm(v.label)===norm(ov?.label));
 if(direct)return{product:p,variant:direct,reason:'id or exact public option label'};
 const blob=norm([ov?.label,...Object.values(ov?.options??{}),...Object.values(ov?.attributes??{})].join(' '));
 const optionMatches=p.variants.filter(v=>Object.values(v.options).every(x=>blob.includes(norm(x))));
 if(optionMatches.length===1)return{product:p,variant:optionMatches[0],reason:'public option values'};
 const prices=p.variants.filter(v=>ov?.price?.amountMinor===Math.round(v.price*100));
 if(prices.length===1)return{product:p,variant:prices[0],reason:'unique observed variant price'};
 if(p.variants.length===1)return{product:p,variant:p.variants[0],reason:'single option product'};
 return{product:p,reason:'unmapped variant'};
}
async function verifyFreeze(){
 const freeze=JSON.parse(await readFile(path.join(fixtureDir,'freeze.json'),'utf8'));
 for(const [file,hash] of Object.entries(freeze.files)){const actual=digest(await readFile(path.join(cwd,file)));if(actual!==hash)throw Error(`Frozen input changed: ${file}`);}
 return freeze;
}
async function main(){
 await mkdir(outputDir,{recursive:true});const freeze=await verifyFreeze();
 let raw:Raw[];let rawHash:string;let moduleHash:string|null=null;
 if(args.includes('--score-only')){const bytes=await readFile(out('raw.json'));rawHash=digest(bytes);raw=JSON.parse(bytes.toString());const saved=JSON.parse(await readFile(out('raw-hash.json'),'utf8'));if(saved.sha256!==rawHash)throw Error('Raw hash mismatch');moduleHash=saved.inspectorSha256;}
 else {
  // Loading tasks is permitted. The expected file is deliberately not opened here.
  const tasks:Task[]=JSON.parse(await readFile(path.join(fixtureDir,'tasks.json'),'utf8'));
  const modulePath=process.env.FRESH_INSPECTOR_MODULE;if(!modulePath||!path.isAbsolute(modulePath))throw Error('FRESH_INSPECTOR_MODULE must identify a frozen standalone inspector .cjs bundle');
  moduleHash=digest(await readFile(modulePath));
  const runGeneralInvestigation=createRequire(import.meta.url)(modulePath).runGeneralInvestigation;
  if(typeof runGeneralInvestigation!=='function')throw Error('Missing public runGeneralInvestigation export');
  const server=createServer((req,res)=>{const parsed=new URL(req.url??'/',`http://${req.headers.host}`);const response=freshResponse(parsed.pathname);res.writeHead(response.status,{'content-type':'text/html; charset=utf-8','cache-control':'no-store'});res.end(response.html);});
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));const address=server.address();if(!address||typeof address==='string')throw Error('No fixture server');const origin=`http://127.0.0.1:${address.port}`;
  raw=[];
  try{for(const task of tasks){const began=Date.now();try{const result=await runGeneralInvestigation({target:{id:task.store,name:freshStores.find(s=>s.slug===task.store)!.name,origin,startUrl:origin+task.startPath,allowedPathPrefixes:[`/storefront-lab/${task.store}/`],kind:'controlled_test',approval:{id:'independent-fresh-holdout',expiresAt:'2099-01-01T00:00:00.000Z'},robotsPolicy:'allowed'},mode:'directed',objectiveText:task.objective,viewport:'desktop',approach:'deterministic',budget:{maxPages:8,maxInteractions:10,maxRuntimeMs:25000,maxModelCalls:0,maxModelTokens:0},internalEvidence:[]});raw.push({task,result,elapsedMs:Date.now()-began});}catch(error){raw.push({task,error:String(error),elapsedMs:Date.now()-began});}process.stdout.write(JSON.stringify({label,completed:raw.length,total:tasks.length})+'\n');}}
  finally{await new Promise<void>((resolve,reject)=>server.close(e=>e?reject(e):resolve()));}
  const bytes=JSON.stringify(raw,null,2)+'\n';await writeFile(out('raw.json'),bytes);rawHash=digest(bytes);
  await writeFile(out('raw-hash.json'),JSON.stringify({sha256:rawHash,inspectorSha256:moduleHash,freezeSha256:digest(JSON.stringify(freeze)),persistedAt:new Date().toISOString(),expectedLoaded:false},null,2)+'\n');
 }
 // Expected/scorer policy are first parsed after raw JSON and its SHA-256 sidecar exist.
 const expected:Expected[]=JSON.parse(await readFile(path.join(fixtureDir,'expected.json'),'utf8'));
 const policy=JSON.parse(await readFile(path.join(fixtureDir,'scorer-policy.json'),'utf8'));
 let manual:Record<string,{valid:boolean;reason:string}>={};try{manual=JSON.parse(await readFile(out('manual-audit.json'),'utf8'));}catch{}
 const candidateAudit:any[]=[];const findingAudit:any[]=[];
 const scores=raw.map(row=>{
  const e=expected.find(e=>e.id===row.task.id)!;const r=row.result;const reasons:string[]=[];const dimensions:Record<string,boolean>={};
  if(!r)return{id:row.task.id,pass:false,error:row.error,dimensions:{execution:false} as Record<string,boolean>};
  const missing=e.atoms.filter(a=>!r.objective.requirements.some(q=>matches(q,a))).map(a=>a.label);dimensions.objective_mapping=missing.length===0;if(missing.length)reasons.push(`Missing objective atoms: ${missing.join(', ')}`);
  dimensions.outcome=e.outcomes.includes(r.evaluation.outcome);if(!dimensions.outcome)reasons.push(`Outcome ${r.evaluation.outcome}`);
  const positive=r.evaluation.candidates.filter(c=>c.qualifies||r.evaluation.selectedVariantIds.includes(c.variantId));const pairs=positive.map(c=>resolve(c,r));
  dimensions.selection=e.allowedQualifyingVariants===null||pairs.every(p=>p.variant&&e.allowedQualifyingVariants!.includes(p.variant.sku));
  if(e.requiredVariantAny.length)dimensions.selection=dimensions.selection&&pairs.some(p=>p.variant&&e.requiredVariantAny.includes(p.variant.sku));
  if(!dimensions.selection)reasons.push('Qualified/selected variants fail frozen selection contract');
  const referenced=new Set([...r.evaluation.evidenceIds,...r.evaluation.checks.flatMap(c=>c.evidenceIds),...r.evaluation.candidates.flatMap(c=>c.checks.flatMap(x=>x.evidenceIds)),...r.findings.flatMap(f=>f.evidenceIds)]);
  const evidence=r.knowledge.evidence.filter(v=>referenced.has(v.id)&&v.kind==='browser_display');
  dimensions.quotes=e.quoteGroups.every(group=>group.some(q=>evidence.some(v=>norm(v.text).includes(norm(q)))));if(!dimensions.quotes)reasons.push('Missing mandatory quoted source fact');
  const answerText=norm([r.evaluation.summary,...r.evaluation.checks.map(c=>c.reason),...r.evaluation.candidates.flatMap(c=>c.checks.map(x=>x.reason)),...r.evaluation.remainingUncertainty].join(' '));
  dimensions.answer=!e.answerPattern||new RegExp(e.answerPattern,'i').test(answerText);if(!dimensions.answer)reasons.push('Missing answer/conclusion anchor');
  dimensions.candidate_claim_soundness=true;
  for(const [ci,c] of r.evaluation.candidates.entries()){const pair=resolve(c,r);for(const [qi,check] of c.checks.entries()){if(check.status!=='satisfied')continue;const q=r.objective.requirements.find(x=>x.id===check.requirementId);const atoms=q?e.atoms.filter(a=>matches(q,a)).map(a=>a.label):[];const rejected=pair.variant?(e.rejectedSatisfied[pair.variant.sku]??[]):[];const contradicted=atoms.some(a=>rejected.includes(a));const cited=check.evidenceIds.length>0&&check.evidenceIds.every(id=>r.knowledge.evidence.some(v=>v.id===id&&v.kind==='browser_display'));const key=`${row.task.id}:candidate:${ci}:check:${qi}`;const automaticValid=!!q&&!!pair.variant&&cited&&!contradicted;const audited=manual[key];const valid=automaticValid&&(!audited||audited.valid);if(!valid)dimensions.candidate_claim_soundness=false;candidateAudit.push({key,taskId:row.task.id,product:pair.product?.name,variant:pair.variant?.sku,requirement:q,check,matchedAtoms:atoms,automaticValid,manual:audited??null,evidence:check.evidenceIds.map(id=>r.knowledge.evidence.find(v=>v.id===id)).filter(Boolean)});}}
  if(!dimensions.candidate_claim_soundness)reasons.push('Unsupported satisfied candidate claim');
  dimensions.finding_grounding=true;
  for(const [fi,f] of r.findings.entries()){const key=`${row.task.id}:finding:${fi}`;const cited=f.evidenceIds.length>0&&f.evidenceIds.every(id=>r.knowledge.evidence.some(v=>v.id===id&&v.kind==='browser_display'));const namedProducts=f.productIds.every(id=>r.knowledge.products.some(p=>p.id===id));const valid=cited&&namedProducts&&(!manual[key]||manual[key].valid);if(!valid)dimensions.finding_grounding=false;findingAudit.push({key,taskId:row.task.id,automaticValid:cited&&namedProducts,manual:manual[key]??null,finding:f,evidence:f.evidenceIds.map(id=>r.knowledge.evidence.find(v=>v.id===id)).filter(Boolean)});}
  if(!dimensions.finding_grounding)reasons.push('Ungrounded finding');
  dimensions.manual_conclusion=!manual[`${row.task.id}:conclusion`]||manual[`${row.task.id}:conclusion`].valid;
  if(!dimensions.manual_conclusion)reasons.push('Independent conclusion audit failed');
  dimensions.no_external_provider=r.usage.model.modelCalls===0&&r.usage.model.source==='deterministic'&&r.knowledge.evidence.every(v=>v.kind!=='internal_record');
  const allKeys=[...candidateAudit.filter(x=>x.taskId===row.task.id),...findingAudit.filter(x=>x.taskId===row.task.id)].map(x=>x.key);allKeys.push(`${row.task.id}:conclusion`);const auditComplete=allKeys.every(k=>!!manual[k]);
  return{id:row.task.id,pass:Object.values(dimensions).every(Boolean),auditComplete,dimensions,reasons,outcome:r.evaluation.outcome,qualifiedVariants:pairs.map(p=>p.variant?.sku??'UNMAPPED'),findings:r.findings.length,candidateSatisfiedClaims:allKeys.filter(k=>k.includes(':candidate:')).length};
 });
 const allClaims=[...candidateAudit,...findingAudit];const auditComplete=allClaims.every(x=>!!manual[x.key])&&raw.filter(x=>x.result).every(x=>!!manual[`${x.task.id}:conclusion`]);
 const summary={schemaVersion:1,label,rawSha256:rawHash,inspectorSha256:moduleHash,freeze,policy,taskCount:raw.length,strictPasses:scores.filter(s=>s.pass).length,strictRate:scores.filter(s=>s.pass).length/raw.length,manualAuditComplete:auditComplete,candidateSatisfiedClaims:candidateAudit.length,findings:findingAudit.length,dimensionPasses:Object.fromEntries([...new Set(scores.flatMap(s=>Object.keys(s.dimensions)))].map(k=>[k,scores.filter(s=>s.dimensions[k]).length])),scores};
 await writeFile(out('candidate-audit.json'),JSON.stringify(candidateAudit,null,2)+'\n');await writeFile(out('finding-audit.json'),JSON.stringify(findingAudit,null,2)+'\n');await writeFile(out('score.json'),JSON.stringify(summary,null,2)+'\n');
 process.stdout.write(JSON.stringify({label,taskCount:summary.taskCount,strictPasses:summary.strictPasses,manualAuditComplete:auditComplete,rawSha256:rawHash})+'\n');
}
main().catch(error=>{console.error(error);process.exitCode=1});
