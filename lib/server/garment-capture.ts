import { isConflictCode } from "@/lib/server/conflict-code";
import {createHash} from 'node:crypto';
import {currentViews,stableJSON} from '@/lib/smart-capture/views';
import {captureDB,captureCheck,captureAsset,clothingProfile,sourceBytes} from './smart-capture';
import type {OperationalActor} from './operational/authz';
import {enqueueGarment,type GarmentJob} from './garment-queue';
import {appendVisual} from '@/lib/smart-capture/profile';
import {garmentMapping,GARMENT_MAPPING_VERSION} from '@/lib/smart-capture/garment-mapping';
import {visionModel,type VisionFile} from './vision-provider';
import {validateProfile,type ClothingProfile,type VisualProposal} from '@/lib/smart-capture/validation';
import {analyseGarmentBytes,type WorkerContext} from './garment-worker';
import {classificationLaneEnabled} from './classification-lane';
import {prepareCaptureImage} from '@/lib/visual-decomposition/capture-image';

export async function enqueueCaptureGarment(a:OperationalActor,row:any){
 const profile=await clothingProfile(a,row.profile_id);
 return enqueueGarment({businessId:a.businessId,captureRunId:row.id,key:`${row.input_key}:surface-v1`,payload:{kind:'capture',businessId:a.businessId,userId:a.userId,captureId:row.id,profileId:profile.id,...(row.profile_shape?.capQueryAssetId?{capQueryAssetId:row.profile_shape.capQueryAssetId}:{}),assetIds:row.asset_ids,profileAssets:profile.document.assets,components:profile.document.components,category:profile.document.catalogue_kind}});
}
export async function workerActor(job:Pick<GarmentJob,'business_id'|'job_input'>):Promise<OperationalActor>{
 const db=captureDB();const user=captureCheck(await db.from('user_profiles').select('business_id,role').eq('user_id',job.job_input.userId).eq('business_id',job.business_id).maybeSingle());
 if(!user||!['owner','admin','manager','staff','purchase','inventory','production'].includes(user.role))throw Error('Capture permission revoked');
 const group=captureCheck(await db.from('business_groups').select('id,is_demo').or(`auth_business_id.eq.${job.business_id},id.eq.${job.business_id}`).maybeSingle());
 return {userId:job.job_input.userId,businessId:job.business_id,businessGroupId:group?.id||job.business_id,role:user.role,isDemo:Boolean(group?.is_demo)};
}
export async function runCaptureGarment(job:GarmentJob,ctx:WorkerContext,classificationOnly=false){
 const actor=await workerActor(job),input=job.job_input;let output=job.output||{views:{},quick:null},sequence=0;
 const original=await clothingProfile(actor,input.profileId);
 const sourceProfile:ClothingProfile=original.document;
 const stages:any[]=job.stages||[];
 const publish=async(op:string,status='processing',profileRevision?:number,profileDocument?:unknown)=>ctx.publish(`${job.claim_token}:${op}`,{status,stages,output,profileRevision,profileDocument});
 async function importProposal(proposal:VisualProposal,key:string,source:boolean|string=false,raw?:import('@/lib/visual-decomposition/contracts').Decomposition,assetId?:string){
  const geometry=source===true,version=geometry?GARMENT_MAPPING_VERSION:typeof source==='string'?source:undefined;
  // Every retry rereads current human decisions. The RPC atomically fences the
  // lease AND the profile CAS; a retake/category change is rejected by SQL.
  for(let n=0;n<4;n++){
   const latest=await clothingProfile(await workerActor(job),input.profileId);
   if(latest.document.analysis_runs.some((r:{run_id:string})=>r.run_id===key))return;
   const document=appendVisual(latest.document,proposal,{id:key,model:geometry?GARMENT_MAPPING_VERSION:visionModel(),assetIds:assetId?[assetId]:input.assetIds,at:new Date().toISOString(),trustedGeometry:geometry,mappingVersion:version,visualEvidence:raw?.surfaceAnalysis&&assetId?{run_id:job.id,asset_id:assetId,pipeline_version:'surface-v1',source_image_id:raw.image.id,surface_ids:raw.surfaceAnalysis.surfaces.map(s=>s.id)}:undefined});
   try{await publish(`import:${key}`, 'processing',latest.revision,document);return;}catch(e){if(!isConflictCode((e as {code?:string}).code)||n===3)throw e;}
  }
 }
 if(classificationOnly){
  if(input.kind!=='capture'||input.capQueryAssetId||!classificationLaneEnabled(actor.businessId,original.entity_id,sourceProfile.components.find(c=>c.role==='primary')?.category))
   throw Error('Classification scope changed.');
  const snapshot=input.assetIds.slice(-4) as string[];
  const active=new Set(currentViews(sourceProfile).map(view=>view.asset_id));
  if(!snapshot.length||snapshot.some(id=>!active.has(id)))throw Error('sources_changed');
  const downloadStarted=performance.now();
  const sources=await Promise.all(snapshot.map(async assetId=>{
   ctx.signal.throwIfAborted();
   const row=await captureAsset(actor,assetId), originalBytes=await sourceBytes(actor,row);
   const originalSha256=createHash('sha256').update(originalBytes).digest('hex');
   if(originalSha256!==row.metadata?.original?.sha256)throw Error('sources_changed');
   return {assetId,originalBytes,source:{originalSha256}};
  }));
  const {enrichCapturedProduct}=await import('./product-classification-worker');
  await enrichCapturedProduct({job,ctx,files:sources,output,actor:()=>workerActor(job),publish,classificationOnly,downloadMs:performance.now()-downloadStarted});
  const status=output.productClassification?.status;
  const succeeded=status==='completed';
  const unavailable=status==='not_authorized'||status==='budget_exhausted';
  stages.push({id:'product_classification',status:succeeded?'ready':unavailable?'unavailable':'failed'});
  await ctx.publish(`${job.claim_token}:complete`,{status:succeeded?'needs_review':'failed',stages,output,error:succeeded?null:status==='not_authorized'?'classification_not_authorized':status==='budget_exhausted'?'classification_budget_exhausted':output.productClassification?.failure||'classification_failed'});
  return;
 }

 const files:(VisionFile&{assetId:string;originalBytes:Buffer;source:Awaited<ReturnType<typeof prepareCaptureImage>>['source']})[]=[];
 for(const id of input.assetIds){ctx.signal.throwIfAborted();const row=await captureAsset(actor,id);const bytes=await sourceBytes(actor,row);const prepared=await prepareCaptureImage(bytes,row.metadata?.original?.sha256);
  files.push({assetId:id,originalBytes:bytes,name:`${id}.jpg`,mime:'image/jpeg',...prepared});
 }

 if(input.capQueryAssetId){
  const file=files[0];
  if(files.length!==1 || file.assetId!==input.capQueryAssetId)throw Error('sources_changed');
  const current=await clothingProfile(await workerActor(job),input.profileId);
  if(!currentViews(current.document).some(a=>a.asset_id===file.assetId))throw Error('sources_changed');
  const {runCapComparison}=await import('./cap-match-worker');
  const match=await runCapComparison(actor,current.entity_id,job,ctx,file.assetId,file.bytes,file.source,output);
  for(let attempt=0;attempt<4;attempt++){
   const row=await clothingProfile(await workerActor(job),input.profileId);
   if(!currentViews(row.document).some(a=>a.asset_id===file.assetId))throw Error('sources_changed');
   const doc:ClothingProfile=row.document;
   if(doc.cap_design_matches?.some(m=>m.run_id===job.id && m.asset_id===file.assetId))break;
   const next={...doc,revision:row.revision+1,cap_design_matches:[...(doc.cap_design_matches||[]),match]};
   try{await publish('cap-profile','processing',row.revision,validateProfile(next));break;}
   catch(e){if(!isConflictCode((e as {code?:string}).code)||attempt===3)throw e;}
  }
  stages.push({id:'cap_design_match',status:match.outcome==='processing_error'?'failed':'ready'});
  await publish('complete','needs_review');return;
 }

 // On the app's own server: the hosted model reads all photos together. No SAM, DINO or Qwen machine is involved.
 if(ctx.hostedPhotos){
  const {readForShop,PHOTO_READING_VERSION}=await import('./photo-reading'),{shopColours}=await import('./shop-colours');
  const reading=await readForShop(job.business_id,files.map(f=>({assetId:f.assetId,bytes:f.bytes})),original.document,ctx.signal,()=>shopColours(actor.businessGroupId));
  output.photoReading={version:PHOTO_READING_VERSION,model:reading.model,suggestions:reading.proposal.observations.length};
  stages.splice(0,stages.length,{id:'photo_reading',status:'ready'});
  await importProposal(reading.proposal,`${job.id}:photos:${reading.key}`,PHOTO_READING_VERSION);
  await publish('complete','needs_review');return;
 }

 // Optional enrichment uses the same leased job, profile CAS and existing review controls.
 // It has no operational identity or inventory writer. The ordinary SAM/DINO/colour stages remain intact.
 const {enrichCapturedProduct}=await import('./product-classification-worker');
 try{await enrichCapturedProduct({job,ctx,files,output,actor:()=>workerActor(job),publish});}
 catch{ctx.signal.throwIfAborted();output.productClassification={...output.productClassification,status:'processing_error',error:'Classification could not complete; saved originals and ordinary analysis are retained.'};await publish('classification:unavailable');}

 // An explicitly pinned, registry-approved head is evaluated only in shadow.
 const categoryPin=process.env.THREADFLO_VISION_SHADOW_CATEGORY_PIN?.match(/^([a-zA-Z0-9._-]{1,100})@([a-zA-Z0-9._-]{1,100})$/);
 // Surface measurements and Qwen interpretation share the existing leased worker.
 for(const file of files){
  const asset=sourceProfile.assets.find(a=>a.asset_id===file.assetId);
  const categoryContext=categoryPin&&sourceProfile.components.length===1&&asset?.component_ids.length===1&&
    asset.roles.some(role=>role==='front'||role==='overview')
    ? {componentId:asset.component_ids[0],pin:{id:categoryPin[1],version:categoryPin[2]}} : undefined;
  const result=await analyseGarmentBytes(file.bytes,{name:file.name,type:file.mime,assetId:file.assetId,source:file.source,categoryContext},job,ctx,output.views[file.assetId],async raw=>{
   output.views[file.assetId]=raw;
   const mapped=garmentMapping(raw,original.document,file.assetId);
   output.mappings={...output.mappings,[file.assetId]:{version:GARMENT_MAPPING_VERSION,profileRevision:original.revision,...mapped}};
   const quickStages=stages.filter(s=>s.id==='quick_details');
   stages.splice(0,stages.length,...quickStages,...Object.entries(output.views).flatMap(([asset,r])=>(r as any).pipelineRun.stages.map((s:any)=>({...s,assetId:asset}))));
   await publish(`raw:${sequence++}`);
   const proposal=mapped.proposal;
   await importProposal(proposal,`${job.id}:${file.assetId}:${createHash('sha256').update(stableJSON(proposal)).digest('hex').slice(0,20)}`,true,raw,file.assetId);
  });
  output.views[file.assetId]=result;

 }
 stages.push({id:'canonical_import',status:'ready'});await publish('complete','needs_review');
}
