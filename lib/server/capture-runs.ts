import {currentViews,sameIds,stableJSON} from '@/lib/smart-capture/views';
import {inspectCapturePDF} from './capture-pdf';
import {createHash,randomUUID} from 'node:crypto';
import {AuthError} from './auth';
import type {OperationalActor} from './operational/authz';
import {captureAsset,captureCheck,captureDB,clothingProfile,deriveCapture,saveProfile,sourceBytes} from './smart-capture';
import {clothingProposals,documentExtractionService,visionModel,type VisionFile,type VisionUsage} from './vision-provider';
import {invoiceToPurchaseFields} from '@/lib/intelligence/ocr-contract';
import {appendVisual} from '@/lib/smart-capture/profile';
import type {CaptureAsset} from '@/lib/smart-capture/validation';
import {EVIDENCE_BUCKET} from './vision-storage';
import {enqueueCaptureGarment} from './garment-capture';
import {garmentForCapture,retryGarment} from './garment-queue';

export async function readCaptureRun(a:OperationalActor,id:string){
 const row=captureCheck(await captureDB().from('capture_runs').select('*').eq('id',id).eq('business_id',a.businessId).eq('user_id',a.userId).maybeSingle());
 if(!row)throw new AuthError('Capture run not found.',404);
 for(const assetId of row.asset_ids)await captureAsset(a,assetId);
 if(row.profile_id)await clothingProfile(a,row.profile_id);
 if(row.mode==='product'){
  const job=await garmentForCapture(row.id);
  if(job)return {...row,status:job.error==='sources_changed'?'stale':job.status==='needs_review'?'completed':job.status,stage:job.status==='queued'?'waiting_for_worker':job.status==='needs_review'?'review_required':'analysing_details',started_at:job.started_at,attempts:job.attempts,error:job.error,result:{...row.result,garmentJobId:job.id,stages:job.stages}};
 }
 return row;
}
export async function queueCapture(a:OperationalActor,body:{assetIds:string[];profileId?:string}){
 if(!Array.isArray(body.assetIds)||!body.assetIds.length||body.assetIds.length>8||new Set(body.assetIds).size!==body.assetIds.length)throw new AuthError('Choose 1–8 distinct saved sources.',400);
 const assets=await Promise.all(body.assetIds.map(id=>captureAsset(a,id))),first=assets[0];
 if(assets.some(x=>x.status!=='stored'||x.entity_id!==first.entity_id||x.mode!==first.mode||x.target_id!==first.target_id||x.target_type!==first.target_type||x.line_id!==first.line_id)||new Set(assets.map(x=>x.page_id)).size!==assets.length)throw new AuthError('Use current pages of the same record only.',400);
 if(assets.reduce((n,x)=>n+x.expected_size,0)>50*1024*1024)throw new AuthError('Keep analysis below 50 MB.',413);
 if(assets.some(x=>x.expected_mime==='application/pdf')&&assets.length>1)throw new AuthError('Choose one complete PDF or page photos.',400);
 const profile=body.profileId?await clothingProfile(a,body.profileId):null;
 if(first.mode==='product'&&(!profile||profile.target_type!==first.target_type||profile.target_id!==first.target_id||profile.line_id!==first.line_id||profile.entity_id!==first.entity_id||assets.some(x=>!profile.document.assets.some((v:{asset_id:string})=>v.asset_id===x.id))))throw new AuthError('Attach these exact views to this item first.',400);
 if(first.mode==='invoice'&&profile)throw new AuthError('Invoice and product processing must stay separate.',400);
 // Order matters for invoice pagination. No perceptual deduplication across pages/items.
 const manifest=assets.map(x=>({id:x.id,pageId:x.page_id,version:x.version,scan:(x.metadata as CaptureAsset).derivatives.filter(d=>d.purpose==='document_scan').at(-1)?.derivative_id||null}));
 if(profile&&!sameIds(body.assetIds,currentViews(profile.document).map(x=>x.asset_id)))throw new AuthError('Views changed; reload the current selection.',409);
 const profileShape=profile?{category:profile.document.catalogue_kind,components:profile.document.components,views:currentViews(profile.document)}:null;
 const inputKey=createHash('sha256').update(JSON.stringify({business:a.businessId,user:a.userId,entity:first.entity_id,target:[first.target_type,first.target_id,first.line_id],assets:assets.map(x=>[x.id,x.page_id,x.version,(x.metadata as CaptureAsset).original.sha256]),category:profile?.document.catalogue_kind,profile:profile?.id,model:visionModel(),manifest,profileShape,pipeline:'capture-v2.2-supplier-transport',schema:'1.0.0',vocabulary:'1.0.0'})).digest('hex');
 const existing=captureCheck(await captureDB().from('capture_runs').select('id').eq('business_id',a.businessId).eq('user_id',a.userId).eq('input_key',inputKey).maybeSingle());if(existing){const row=await readCaptureRun(a,existing.id);if(row.mode==='product')await enqueueCaptureGarment(a,row);return readCaptureRun(a,existing.id);}
 const since=new Date(Date.now()-3600000).toISOString();
 const count=await captureDB().from('capture_runs').select('id',{head:true,count:'exact'}).eq('business_id',a.businessId).gte('created_at',since);if(count.error)throw new AuthError('Cannot check capture quota.',503);if((count.count||0)>=30)throw new AuthError('Hourly capture limit reached. Originals are saved; continue manually or retry later.',429);
 const id=randomUUID();captureCheck(await captureDB().from('capture_runs').upsert({id,business_id:a.businessId,user_id:a.userId,entity_id:first.entity_id,mode:first.mode,asset_ids:body.assetIds,asset_manifest:manifest,profile_shape:profileShape,profile_id:profile?.id||null,profile_revision:profile?.revision||null,input_key:inputKey},{onConflict:'business_id,user_id,input_key',ignoreDuplicates:true}));
 const saved=captureCheck(await captureDB().from('capture_runs').select('id').eq('business_id',a.businessId).eq('user_id',a.userId).eq('input_key',inputKey).single());const row=await readCaptureRun(a,saved.id);if(row.mode==='product')await enqueueCaptureGarment(a,row);return readCaptureRun(a,saved.id);
}
export async function retryCapture(a:OperationalActor,id:string){
 const row=await readCaptureRun(a,id);
 if(row.mode==='product'){const job=await garmentForCapture(id);if(job){if(job.status==='failed'&&job.attempts>=3)throw new AuthError('Three processing attempts used. Saved sources and available suggestions remain available for manual review.',429);if(job.error==='sources_changed')throw new AuthError('Photos changed. Analyse the current saved views instead.',409);await retryGarment(a.businessId,job.id);}else await enqueueCaptureGarment(a,row);return readCaptureRun(a,id);}
 const expired=row.status==='processing'&&Date.now()-Date.parse(row.started_at)>180000;
 if(row.status!=='failed'&&!expired)return row;
 if(row.attempts>=3)throw new AuthError('Three processing attempts used. Saved sources remain available for manual review.',429);
 captureCheck(await captureDB().from('capture_runs').update({status:'queued',error:null}).eq('id',id).eq('status',row.status).eq('attempts',row.attempts));return readCaptureRun(a,id);
}
export async function processCapture(a:OperationalActor,id:string){
 const initial=await readCaptureRun(a,id);if(initial.mode==='product'||initial.status!=='queued')return;
 const claimed=captureCheck(await captureDB().rpc('claim_capture_run',{p_business:a.businessId,p_id:id,p_attempt:initial.attempts}));if(!claimed)return;
 const attempt=initial.attempts+1;let usage:VisionUsage|null=null;const onUsage=(value:VisionUsage)=>{usage=value;};
 const patch=async(values:Record<string,unknown>)=>captureCheck(await captureDB().from('capture_runs').update(values).eq('id',id).eq('status','processing').eq('attempts',attempt));
 try{
  const files:(VisionFile&{assetId:string})[]=[];
  for(const assetId of initial.asset_ids){
   const row=await deriveCapture(a,assetId),meta=row.metadata as CaptureAsset;
   const expected=initial.asset_manifest.find((m:{id:string})=>m.id===assetId);if((meta.derivatives.filter(d=>d.purpose==='document_scan').at(-1)?.derivative_id||null)!==expected?.scan){await patch({status:'stale',stage:'sources_changed'});return;}
   const derivative=meta.derivatives.filter(d=>d.purpose==='document_scan').at(-1)||meta.derivatives.find(d=>d.purpose==='analysis');let bytes:Buffer;
   if(derivative){const stored=await captureDB().storage.from(EVIDENCE_BUCKET).download(derivative.file.storage_key);if(stored.error||!stored.data)throw Error('Derivative unavailable');bytes=Buffer.from(await stored.data.arrayBuffer());}else bytes=await sourceBytes(a,row);
   if(meta.original.mime_type==='application/pdf'){try{await inspectCapturePDF(bytes);}catch(e){throw new AuthError(e instanceof Error?e.message:'PDF cannot be analysed',400);}}
   files.push({assetId,mime:derivative?.file.mime_type||meta.original.mime_type,name:`source-${assetId}${meta.original.mime_type==='application/pdf'?'.pdf':'.jpg'}`,bytes});
  }
  console.info(JSON.stringify({event:'capture_stage',runId:id,stage:'extracting',attempt,sources:files.length}));
  await patch({stage:'extracting'});
  let result:unknown;
  if(initial.mode==='invoice'){
   const invoice=await documentExtractionService.extract(files,onUsage);
   result={...invoiceToPurchaseFields(invoice,id),status:'extracted',confidence:invoice.confidence.overall,page_assets:initial.asset_ids};
  }else{
   const original=await clothingProfile(a,initial.profile_id);
   if(stableJSON({category:original.document.catalogue_kind,components:original.document.components,views:currentViews(original.document)})!==stableJSON(initial.profile_shape)){await patch({status:'stale',stage:'profile_changed'});return;}
   const proposal=await clothingProposals(files,original.document,onUsage);
   // Only append proposals. A concurrent review is retained on retry; never replace
   // the complete profile snapshot captured before a slow provider call.
   let saved=false;
   for(let tries=0;tries<3&&!saved;tries++){
    const latest=await clothingProfile(a,initial.profile_id);
    if(latest.document.catalogue_kind!==original.document.catalogue_kind||JSON.stringify(latest.document.components)!==JSON.stringify(original.document.components)||!sameIds(currentViews(latest.document).map(x=>x.asset_id),initial.asset_ids)){await patch({status:'stale',stage:'sources_changed',result:{proposal},completed_at:new Date().toISOString()});return;}
    const live=await readCaptureRun(a,id);if(live.status!=='processing'||live.attempts!==attempt)return;
    if(latest.document.analysis_runs.some((r:{run_id:string})=>r.run_id===id)){saved=true;break;}
    try{await saveProfile(a,latest,appendVisual(latest.document,proposal,{id,model:visionModel(),assetIds:initial.asset_ids,at:new Date().toISOString()}));saved=true;}catch(e){if(!(e instanceof AuthError&&e.status===409))throw e;}
   }
   if(!saved)throw new AuthError('Profile is being edited. Retry after the review is saved.',409);
   result={profileId:initial.profile_id,requested_views:proposal.requested_views};
  }
  for(const manifest of initial.asset_manifest){const asset=await captureAsset(a,manifest.id);if(((asset.metadata as CaptureAsset).derivatives.filter(d=>d.purpose==='document_scan').at(-1)?.derivative_id||null)!==manifest.scan){await patch({status:'stale',stage:'sources_changed',result});return;}}
  await patch({status:'completed',stage:'review_required',result,usage,completed_at:new Date().toISOString()});
 }catch(e){await patch({status:'failed',stage:'retry_available',usage,error:e instanceof AuthError?e.message:'Analysis failed or is not configured. Original sources are saved; retry or enter details manually.',completed_at:new Date().toISOString()});}
}
