import { extractionPreview } from "@/lib/passport/extraction-preview";
import {AuthError} from './auth';
import {captureDB,captureCheck} from './smart-capture';
import {passportAccess,passportProfile,sharedPassport} from './shared-passport';
import {legacyProductMedia} from './product-media';
import {garmentForCapture} from './garment-queue';
import {traceAnalysis,diagnosticSafe} from '@/lib/passport/analysis-trace';
import {visionReview} from '@/lib/passport/vision-review';
import {productUIProjection} from '@/lib/passport/resolved';
import {analysisViews,currentViews,mainPhoto} from '@/lib/smart-capture/views';
import {EVIDENCE_BUCKET} from './vision-storage';
import {mapConcurrent} from '@/lib/async-work';
import type {OperationalActor} from './operational/authz';
import type {Decomposition} from '@/lib/visual-decomposition/contracts';
import {UUID} from './sales-workspace';

export function assertAnalysisAdmin(actor:Pick<OperationalActor,'role'>){if(!['owner','admin'].includes(actor.role))throw new AuthError('Administrator access required.',403);}
export async function productAnalysisTrace(actor:OperationalActor,input:{product:string;profile?:string;asset?:string;run?:string;saved?:boolean;preview?:boolean;optionalPreview?:boolean}){
 assertAnalysisAdmin(actor);
 const db=captureDB();let id=input.product;
 if(!UUID.test(id)){
  if(!id||id.length>160)throw new AuthError('Enter an exact product ID or code.',400);
  // Exact equality, no user-supplied PostgREST filter expression.
  const lookups=await Promise.all(['internal_code','metadata->>business_product_code'].map(key=>db.from('products').select('id').eq('business_group_id',actor.businessGroupId).eq(key,id).limit(2)));
  const ids=Array.from(new Set(lookups.flatMap(r=>captureCheck(r).map(x=>x.id))));
  if(ids.length!==1)throw new AuthError('Code is missing or ambiguous. Use an exact product ID.',404);id=ids[0];
 }
 const {product}=await passportAccess(actor,id);
 const passport=await sharedPassport(actor,id,input.profile);
 if(!passport.profile){return {product:passport.product,business:actor.businessId,profiles:passport.profiles,media:passport.gallery||[],failureCategories:passport.profiles.length?['D: Select an exact profile scope']:passport.gallery?.length?['B: Photo exists only in legacy media']:['A: No authorized photo'],profile:null,readinessURL:'/api/internal/product-capture-readiness',inferenceTriggered:false};}
 const {row,profile}=await passportProfile(actor,id,passport.profile.profile_id);
 let runsQuery=db.from('capture_runs').select('id,created_at,status,stage,attempts,error,started_at,completed_at,profile_id,asset_ids,profile_revision,profile_shape,asset_manifest').eq('business_id',actor.businessId).eq('profile_id',row.id).eq('entity_id',product.current_entity_id).eq('mode','product');
 if(input.run){if(!UUID.test(input.run))throw new AuthError('Invalid run.',400);runsQuery=runsQuery.eq('id',input.run);}
 const runs=captureCheck(await runsQuery.order('created_at',{ascending:false}).limit(input.run?1:20));
 if(input.run&&!runs.length)throw new AuthError('Run is not part of this product/profile.',404);
 const run=runs[0]||null;
 const job=run?await garmentForCapture(run.id):null;
 if(job&&(job.business_id!==actor.businessId||job.job_input.profileId!==row.id))throw new AuthError('Analysis scope mismatch.',403);
 const ids=profile.assets.filter(a=>a.kind==='image').map(a=>a.asset_id);
 if(input.asset&&!ids.includes(input.asset))throw new AuthError('Asset is not part of this product/profile.',404);
 const assets=ids.length?captureCheck(await db.from('capture_assets').select('id,status,original_path,entity_id').eq('business_id',actor.businessId).in('id',ids)):[];
 const media=await mapConcurrent(profile.assets.filter(a=>a.kind==='image'),3,async a=>{
  const asset=assets.find(r=>r.id===a.asset_id);const present=asset?.status==='stored'&&!(await db.storage.from(EVIDENCE_BUCKET).info(asset.original_path)).error;
  return {id:a.asset_id,source:'capture',role:a.roles,main:mainPhoto(profile)?.asset_id===a.asset_id,active:currentViews(profile).some(v=>v.asset_id===a.asset_id),status:asset?.status||'missing',accessible:Boolean(present),analysed:run?.asset_ids.includes(a.asset_id)||false};
 });
 let legacy:unknown[]=[];try{legacy=await legacyProductMedia(actor,id);}catch{legacy=[{status:'legacy media lookup unavailable'}];}
 const views=Object.fromEntries(Object.entries(job?.output?.views||{}).filter(([asset])=>ids.includes(asset)&&run?.asset_ids.includes(asset))) as Record<string,Decomposition>;
 const selectedAsset=input.asset||(mainPhoto(profile)?.asset_id&&views[mainPhoto(profile)!.asset_id]?mainPhoto(profile)!.asset_id:Object.keys(views)[0]);
 if(input.saved||input.preview){
  if (input.preview && selectedAsset && !currentViews(profile).some(asset => asset.asset_id === selectedAsset))
   throw new AuthError('Photo is no longer active.',404);
  if (!selectedAsset || !views[selectedAsset] || !run?.asset_ids.includes(selectedAsset)) {
   if (input.preview && input.optionalPreview && selectedAsset && input.asset === selectedAsset)
    return {productId:id,profileId:row.id,assetId:selectedAsset,preview:null};
   throw new AuthError('No stored decomposition for this exact source. No inference was started.',404);
  }
  if(input.preview){
   return {productId:id,profileId:row.id,assetId:selectedAsset,runId:run.id,preview:extractionPreview(views[selectedAsset]),imageUrl:`/api/products/${id}/passport/photo/${selectedAsset}?profile=${row.id}&view=oriented_source`};
  }
  const result=diagnosticSafe(views[selectedAsset]);
  if(JSON.stringify(result).length>15*1024*1024)throw new AuthError('Stored result is too large for browser inspection.',413);
  return {productId:id,profileId:row.id,runId:run.id,assetId:selectedAsset,status:job?.status,result,mappings:job?.output?.mappings?.[selectedAsset]||null,reviewedValues:traceAnalysis(profile,views,job?.id||'').projection.filter(v=>v.status==='reviewed'),imageUrl:`/api/products/${id}/passport/photo/${selectedAsset}?profile=${row.id}&view=oriented_source`,inferenceTriggered:false};
 }
 const worker=await db.from('product_worker_heartbeats').select('last_seen,capabilities,version').order('last_seen',{ascending:false}).limit(1);
 const recent=!worker.error&&worker.data?.[0]&&Date.now()-Date.parse(worker.data[0].last_seen)<90000;
 const evaluated=traceAnalysis(profile,views,job?.id||'');
 const reasons:string[]=[];
 if(!media.length)reasons.push(legacy.length?'B: Photo exists only in legacy media':'A: No photo');
 if(media.some(m=>!m.accessible))reasons.push('C: Photo missing or upload incomplete');
 if(!run)reasons.push('E: No run queued');
 if(job?.status==='queued'&&!recent)reasons.push('F: No recent worker heartbeat (inference not confirmed running)');
 if(job?.status==='failed')reasons.push('G: Worker job failed');
 if(Object.values(views).some(v=>v.semantic&&v.semantic.status!=='ready'))reasons.push('H: Semantic stage unavailable or invalid');
 if(Object.values(views).some(v=>v.semantic?.rejections.length))reasons.push('I: Semantic proposals rejected');
 if(evaluated.mappings.some(m=>m.reason.startsWith('SKIPPED')))reasons.push('J: One or more proposals did not map');
 if(evaluated.mappings.some(m=>m.failureCategory==='K'))reasons.push('K: Observation exists but resolver omits it; inspect source/review history');
 if(evaluated.mappings.some(m=>m.reason==='MAPPED'&&!m.observationIds.length))reasons.push('J: Adapter maps this value now, but no matching imported observation exists');
 if(evaluated.mappings.some(m=>m.failureCategory==='M'))reasons.push('M: Human review or historical-source filtering controls displayed value');
 return diagnosticSafe({product:passport.product,business:actor.businessId,profiles:passport.profiles,media:[...media,...legacy],profile:{id:row.id,subject:profile.subject,category:profile.catalogue_kind,revision:profile.revision,active:currentViews(profile).map(a=>a.asset_id),analysisInputs:analysisViews(profile).map(a=>a.asset_id)},
  selectedAsset,run,runs: runs.map(r=>({id:r.id,created_at:r.created_at})),worker:job?{id:job.id,status:job.status,workerId:job.worker_id,attempts:job.attempts,leaseUntil:job.lease_until,leaseState:job.status==='processing'?(Date.parse(job.lease_until)>Date.now()?'live':'expired'):'not claimed',error:job.error,stages:job.stages}:null,
  readiness:{heartbeat:worker.error?'table unavailable':worker.data?.[0]||null,recent:Boolean(recent)},
  modelStages:Object.entries(views).map(([asset,v])=>({asset,run:v.pipelineRun,stages:v.pipelineRun.stages,runtime:v.runtime,semantic:v.semantic,embeddings:v.embeddings.map(e=>({id:e.id,model:e.modelId,dimension:e.dimension})),maskCount:v.regions.filter(r=>r.mask).length})),
  specialistReview:visionReview(profile,views,job?.id||''),storedMapping:job?.output?.mappings||null,...evaluated,knowledge:passport.knowledge,projection:passport.knowledge?productUIProjection(passport.knowledge):evaluated.projection,uiContext:{photo:selectedAsset||null,category:profile.catalogue_kind,unobservedFieldsRemain:'unknown'},canonical:{observations:profile.observations,reviewEvents:profile.review_events,evidence:profile.evidence,analysisRuns:profile.analysis_runs},failureCategories:reasons,inferenceTriggered:false});
}
