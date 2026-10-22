import {randomUUID} from 'node:crypto';
import {claimGarment,claimCapture,renewGarment,publishGarment,getGarmentJob,type GarmentJob} from './garment-queue';
import {readImageBytes} from './visual-store';
import {decomposeImage} from '@/lib/visual-decomposition/engine';
import {attachPretrainedModels} from '@/lib/visual-decomposition/pretrained';
import {readSemanticAttributes} from '@/lib/intelligence/semantic-worker';
import type {Decomposition} from '@/lib/visual-decomposition/contracts';
import {runtimeFailure} from '@/lib/visual-decomposition/runtime-error';
import {SURFACE_VERSION} from '@/lib/visual-decomposition/surface-contract';
import {attachVisualInterpretations} from '@/lib/visual-decomposition/visual-only';
import {noteWorkerPhase} from '@/lib/observability/hooks';

export class LostGarmentLease extends Error{constructor(){super('Worker ownership lost');}}
export type WorkerContext={signal:AbortSignal;publish:(op:string,values:Parameters<typeof publishGarment>[2])=>Promise<void>};
export async function runOwnedGarment(job:GarmentJob,work:(ctx:WorkerContext)=>Promise<void>,options:{leaseSeconds?:number;heartbeatMs?:number;deadlineMs?:number}={}){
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
   catch(e){if(e instanceof LostGarmentLease||(e as {code?:string}).code==='40001')throw e;if(attempt===2)throw e;await new Promise(r=>setTimeout(r,100));}
  }
 };
 await noteWorkerPhase(job,'start');
 let completed=false;
 try{await Promise.race([work({signal:controller.signal,publish}),new Promise<never>((_,reject)=>controller.signal.addEventListener('abort',()=>reject(controller.signal.reason),{once:true}))]);completed=true;}
 catch(e){
  if(!lost){const latest=await getGarmentJob(job.id).catch(()=>null);const message=e instanceof Error?e.message:'';const code=controller.signal.aborted?'job_deadline_exceeded':/not configured/i.test(message)?'missing_provider_configuration':/timeout|timed out/i.test(message)?'provider_timeout':/sources_changed/.test(message)?'sources_changed':/provider unavailable/i.test(message)?'provider_failure':/download/.test(message)?'source_download_failed':/Incomplete|JSON|schema|extraction/i.test(message)?'validation_failed':'worker_failed';
   // SQL rechecks token/expiry even in the error path. Never fail a replacement.
   await publishGarment(job,`failure:${job.claim_token}`,{status:'failed',stages:latest?.stages||[],error:code}).catch(()=>undefined);
   await noteWorkerPhase(job,'failure',code,message,e instanceof Error?e.stack:undefined);
  }
  if(!(e instanceof LostGarmentLease))console.error('[garment-worker]',{job:job.id,attempt:job.attempts,error:controller.signal.aborted?'deadline_or_ownership':'worker_failed'});
 }finally{clearInterval(timer);clearTimeout(watchdog);controller.abort();}
 if(completed)await noteWorkerPhase(job,'success');
}

export async function analyseGarmentBytes(bytes:Buffer,file:{name:string;type:string;assetId?:string},job:GarmentJob,ctx:WorkerContext,previous?:Decomposition,onPreview?:(r:Decomposition)=>Promise<void>){
 ctx.signal.throwIfAborted();
 const extension=file.type==='image/png'?'png':file.type==='image/webp'?'webp':'jpg';
 let result=previous?.pipelineRun.version===SURFACE_VERSION?previous:await decomposeImage(bytes,{name:'Product photo',mime:file.type,runId:job.id,sourceAssetId:file.assetId});
 ctx.signal.throwIfAborted();await onPreview?.(result);
 // Stages have their own 180s subprocess timeout. Heartbeats do not extend it.
 if(!result.runtime?.sam2||!result.runtime?.dinov2||result.runtime.sam2.error||result.runtime.dinov2.error){
  for(const stage of result.pipelineRun.stages)if((stage.id==='pretrained_segmentation'&&(!result.runtime?.sam2||result.runtime.sam2.error))||(stage.id==='learned_embeddings'&&(!result.runtime?.dinov2||result.runtime.dinov2.error)))Object.assign(stage,{status:'processing',startedAt:new Date().toISOString(),error:null});
  await onPreview?.(result);result=await attachPretrainedModels(result,bytes,extension,ctx.signal);ctx.signal.throwIfAborted();await onPreview?.(result);
 }
 if(result.semantic?.status!=='ready'){
  result.pipelineRun.stages=result.pipelineRun.stages.filter(s=>s.id!=='semantic_attributes');
  const stage={id:'semantic_attributes',status:'processing' as const,startedAt:new Date().toISOString(),completedAt:null,error:null};result.pipelineRun.stages.push(stage);await onPreview?.(result);
  result={...result,semantic:await readSemanticAttributes(bytes,extension,ctx.signal,result)};ctx.signal.throwIfAborted();
  Object.assign(stage,{status:result.semantic?.status==='ready'?'ready':'failed',completedAt:new Date().toISOString(),error:result.semantic?.status==='ready'?null:result.semantic?.status==='invalid'?'invalid_model_output':runtimeFailure(result.semantic?.error||'Semantic unavailable').code});
  // Interpretations clone the result: finalize the stage before that copy.
  result=attachVisualInterpretations(result);
  await onPreview?.(result);
 }
 return result;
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
export async function workOneGarment(worker=`${process.pid}:${randomUUID()}`,options:Parameters<typeof runOwnedGarment>[2]={},id:string|null=null,kind:'invoice'|'garment'='garment'){
 const job=kind==='invoice'?await claimCapture(worker,kind,options.leaseSeconds||60,id):await claimGarment(worker,options.leaseSeconds||60,id);if(!job)return false;
 await runOwnedGarment(job,async ctx=>{if(job.job_input.kind==='invoice'){const {runInvoice}=await import('./invoice-worker');await runInvoice(job,ctx);}else if(job.job_input.kind==='capture'){const {runCaptureGarment}=await import('./garment-capture');await runCaptureGarment(job,ctx);}else await runVisualGarment(job,ctx);},options);return true;
}
