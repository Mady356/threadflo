import { isConflictCode } from "@/lib/server/conflict-code";
import {randomUUID} from 'node:crypto';
import {claimGarment,claimCapture,claimClassification,renewGarment,publishGarment,getGarmentJob,type GarmentJob} from './garment-queue';
import {readImageBytes} from './visual-store';
import {decomposeImage} from '@/lib/visual-decomposition/engine';
import {attachPretrainedModels} from '@/lib/visual-decomposition/pretrained';
import {readSemanticAttributes} from '@/lib/intelligence/semantic-worker';
import type {Decomposition} from '@/lib/visual-decomposition/contracts';
import {runtimeFailure} from '@/lib/visual-decomposition/runtime-error';
import {featureIdentity,reusableFeatures} from '@/lib/visual-decomposition/feature-cache';
import {attachUsage,stageUsage,type StageUsage} from '@/lib/visual-decomposition/usage';
import {attachVisualInterpretations} from '@/lib/visual-decomposition/visual-only';
import {runVisionSpecialists} from '@/lib/visual-decomposition/specialists';
import {approvedCategoryCandidate} from '@/lib/intelligence/improvement/category';
import {optionalSpecialist} from '@/lib/intelligence/improvement/ensemble';
import {noteWorkerPhase} from '@/lib/observability/hooks';

export class LostGarmentLease extends Error{constructor(){super('Worker ownership lost');}}
export type WorkerContext={signal:AbortSignal;hostedPhotos?:boolean;publish:(op:string,values:Parameters<typeof publishGarment>[2])=>Promise<void>};
export async function runOwnedGarment(job:GarmentJob,work:(ctx:WorkerContext)=>Promise<void>,options:{leaseSeconds?:number;heartbeatMs?:number;deadlineMs?:number;hostedPhotos?:boolean}={}){
 const lease=options.leaseSeconds||60,heartbeat=options.heartbeatMs||10000,deadline=options.deadlineMs||600000;
 if(heartbeat>=lease*1000/2)throw Error('Heartbeat must be less than half the lease');
 const controller=new AbortController();let busy=false,lost=false,lastConfirmed=performance.now();
 const lose=()=>{lost=true;controller.abort(new LostGarmentLease());};
 const timer=setInterval(()=>{if(lost||controller.signal.aborted)return;if(performance.now()-lastConfirmed>=lease*1000-heartbeat){lose();return;}if(busy)return;busy=true;void renewGarment(job,lease).then(ok=>{if(ok)lastConfirmed=performance.now();else lose();}).catch(()=>{if(performance.now()-lastConfirmed>=lease*1000-heartbeat)lose();}).finally(()=>{busy=false;});},heartbeat);
 const watchdog=setTimeout(()=>controller.abort(new Error('job_deadline_exceeded')),deadline);
 const publish:WorkerContext['publish']=async(op,values)=>{
  controller.signal.throwIfAborted();
  if(performance.now()-lastConfirmed>=lease*1000-heartbeat){lose();throw new LostGarmentLease();}
  // Retry/reconcile the SAME operation if a response is lost; never rerun models.
  for(let attempt=0;attempt<3;attempt++){
   try{if(!await publishGarment(job,op,values)){lose();throw new LostGarmentLease();}return;}
   catch(e){if(e instanceof LostGarmentLease||isConflictCode((e as {code?:string}).code))throw e;if(attempt===2)throw e;await new Promise(r=>setTimeout(r,100));}
  }
 };
 await noteWorkerPhase(job,'start');
 let completed=false;
 try{await Promise.race([work({signal:controller.signal,publish,hostedPhotos:options.hostedPhotos}),new Promise<never>((_,reject)=>controller.signal.addEventListener('abort',()=>reject(controller.signal.reason),{once:true}))]);completed=true;}
 catch(e){
  if(!lost){const latest=await getGarmentJob(job.id).catch(()=>null);const message=e instanceof Error?e.message:'';const code=controller.signal.aborted?'job_deadline_exceeded':/not configured/i.test(message)?'missing_provider_configuration':((e instanceof Error && e.name === 'TimeoutError') || /timeout|timed out/i.test(message))?'provider_timeout':/sources_changed/.test(message)?'sources_changed':/provider unavailable/i.test(message)?'provider_failure':/download/.test(message)?'source_download_failed':/Incomplete|JSON|schema|extraction/i.test(message)?'validation_failed':'worker_failed';
   // SQL rechecks token/expiry even in the error path. Never fail a replacement.
   await publishGarment(job,`failure:${job.claim_token}`,{status:'failed',stages:latest?.stages||[],error:code}).catch(()=>undefined);
   await noteWorkerPhase(job,'failure',code,message,e instanceof Error?e.stack:undefined);
  }
  if(!(e instanceof LostGarmentLease))console.error('[garment-worker]',{job:job.id,attempt:job.attempts,error:controller.signal.aborted?'deadline_or_ownership':'worker_failed'});
 }finally{clearInterval(timer);clearTimeout(watchdog);controller.abort();}
 if(completed){
  // A worker can publish a bounded model failure and return normally. Report the stored outcome.
  const final=await getGarmentJob(job.id).catch(()=>null);
  if(final?.status==='failed')await noteWorkerPhase(job,'failure',final.error||'worker_failed');
  else if(final?.status==='needs_review'||final?.status==='ready')await noteWorkerPhase(job,'success');
 }
}

export async function analyseGarmentBytes(bytes:Buffer,file:{name:string;type:string;assetId?:string;source?:{originalSha256:string;preprocessing:string;normalizeMs:number;alphaComposited?:boolean};categoryContext?:{componentId:string;pin:{id:string;version:string}}},job:GarmentJob,ctx:WorkerContext,previous?:Decomposition,onPreview?:(r:Decomposition)=>Promise<void>){
 ctx.signal.throwIfAborted();
 const extension=file.type==='image/png'?'png':file.type==='image/webp'?'webp':'jpg';
 const started=performance.now(), stages:StageUsage[]=[];
 if(file.source)stages.push(stageUsage('normalize','complete',file.source.normalizeMs));
 const identity=featureIdentity({businessId:job.business_id,runId:job.id,assetId:file.assetId},bytes,file.source);
 const cached=reusableFeatures(previous,job.id,identity);
 const classicalStart=performance.now(),cpuStart=process.cpuUsage();
 const foundation=cached??await decomposeImage(bytes,{name:'Product photo',mime:file.type,runId:job.id,sourceAssetId:file.assetId});
 let result={...foundation,featureIdentity:identity,pipelineRun:{...foundation.pipelineRun,stages:foundation.pipelineRun.stages.map(stage=>({...stage}))}};
 const cpu=process.cpuUsage(cpuStart);
 stages.push(cached?stageUsage('classical','reused'):stageUsage('classical','complete',performance.now()-classicalStart,undefined,(cpu.user+cpu.system)/1000));
 const preview=async()=>{result={...attachUsage(result,job.attempts,performance.now()-started+(file.source?.normalizeMs??0),stages),featureIdentity:identity};await onPreview?.(result);};
 ctx.signal.throwIfAborted();await preview();
 const reuseSam=Boolean(result.runtime?.sam2&&!result.runtime.sam2.error);
 const reuseDino=Boolean(result.runtime?.dinov2&&!result.runtime.dinov2.error);
 if(reuseSam)stages.push(stageUsage('sam','reused'));
 if(reuseDino)stages.push(stageUsage('dino','reused'));
 // Stages have their own 180s subprocess timeout. Heartbeats do not extend it.
 if(!reuseSam||!reuseDino){
  for(const stage of result.pipelineRun.stages)if((stage.id==='pretrained_segmentation'&&(!result.runtime?.sam2||result.runtime.sam2.error))||(stage.id==='learned_embeddings'&&(!result.runtime?.dinov2||result.runtime.dinov2.error)))Object.assign(stage,{status:'processing',startedAt:new Date().toISOString(),error:null});
  await preview();
  result={...await attachPretrainedModels(result,bytes,extension,ctx.signal),featureIdentity:identity};
  for(const [reused,stage,runtime] of [[reuseSam,'sam',result.runtime?.sam2],[reuseDino,'dino',result.runtime?.dinov2]] as const){
   if(!reused)stages.push(stageUsage(stage,runtime&&!runtime.error?'complete':'failed',null,runtime));
  }
  ctx.signal.throwIfAborted();await preview();
 }
 if(result.semantic?.status!=='ready'){
  result.pipelineRun.stages=result.pipelineRun.stages.filter(s=>s.id!=='semantic_attributes');
  const stage={id:'semantic_attributes',status:'processing' as const,startedAt:new Date().toISOString(),completedAt:null,error:null};result.pipelineRun.stages.push(stage);await preview();
  const semanticStart=performance.now();
  result={...result,semantic:await readSemanticAttributes(bytes,extension,ctx.signal,result)};ctx.signal.throwIfAborted();
  Object.assign(stage,{status:result.semantic?.status==='ready'?'ready':'failed',completedAt:new Date().toISOString(),error:result.semantic?.status==='ready'?null:result.semantic?.status==='invalid'?'invalid_model_output':runtimeFailure(result.semantic?.error||'Semantic unavailable').code});
  // Interpretations clone the result: finalize the stage before that copy.
  result={...attachVisualInterpretations(result),featureIdentity:identity};
  stages.push(stageUsage('qwen',result.semantic?.status==='ready'?'complete':'failed',performance.now()-semanticStart,result.semantic));
  await preview();
 }else stages.push(stageUsage('qwen','reused'));
 const specialistStart=performance.now();
 let visionCandidates=runVisionSpecialists(result);
 stages.push(stageUsage('specialists','complete',performance.now()-specialistStart));
 if(file.categoryContext){
  const {pin,componentId}=file.categoryContext, headStart=performance.now();
  const candidate=await optionalSpecialist(()=>approvedCategoryCandidate(result,pin,componentId));
  ctx.signal.throwIfAborted();
  stages.push(stageUsage('category_head',candidate?'complete':'failed',performance.now()-headStart));
  if(candidate){
   visionCandidates=visionCandidates.map(item=>item.attribute==='category'
    ? {...item,evidence:{...item.evidence,componentId}}
    : item);
   visionCandidates.push(candidate);
  }
 }
 return attachUsage({...result,visionCandidates},job.attempts,performance.now()-started+(file.source?.normalizeMs??0),stages);
}

export async function runVisualGarment(job:GarmentJob,ctx:WorkerContext){
 const source=await readImageBytes(job.job_input.businessId,job.job_input.imageId);
 if(!source||source.image.sha256!==job.job_input.sha256)throw Error('Source version changed');
 let sequence=0;
 const result=await analyseGarmentBytes(source.body,{name:source.image.name,type:source.image.mime},job,ctx,job.output||undefined,async result=>{
  await ctx.publish(`${job.claim_token}:preview:${sequence++}`,{stages:result.pipelineRun.stages,output:result});
 });
 await ctx.publish(`${job.claim_token}:complete`,{status:'needs_review',stages:result.pipelineRun.stages,output:result});
}
export async function workOneGarment(worker=`${process.pid}:${randomUUID()}`,options:Parameters<typeof runOwnedGarment>[2]={},id:string|null=null,kind:'invoice'|'garment'|'classification'='garment'){
 const lease=options.leaseSeconds||60;
 const scope=kind==='classification'?(await import('./classification-lane')).classificationScope():null;
 if(kind==='classification'&&!scope)throw Error('Classification worker scope required.');
 const job=scope?await claimClassification(worker,lease,id,scope):kind==='invoice'?await claimCapture(worker,kind,lease,id):await claimGarment(worker,lease,id);
 if(!job)return false;
 await runOwnedGarment(job,async ctx=>{
  if(kind==='classification'){const {runCaptureGarment}=await import('./garment-capture');await runCaptureGarment(job,ctx,true);}
  else if(job.job_input.kind==='invoice'){const {runInvoice}=await import('./invoice-worker');await runInvoice(job,ctx);}
  else if(job.job_input.kind==='capture'){const {runCaptureGarment}=await import('./garment-capture');await runCaptureGarment(job,ctx);}
  else if(job.job_input.kind==='vision_capture_session'){const {visionCaptureProposal}=await import('@/lib/vision/capture-session');await ctx.publish(`${job.claim_token}:complete`,{status:'needs_review',stages:[],output:visionCaptureProposal(job.job_input)});}
  else if(job.job_input.kind==='motif_feature'){const {runMotifFeatureJob}=await import('./motif-feature-job');await runMotifFeatureJob(job,ctx);}
  else await runVisualGarment(job,ctx);
 },options);return true;
}
