import {currentViews} from '@/lib/smart-capture/views';
import {createHash,randomUUID} from 'node:crypto';
import {AuthError} from './auth';
import type {OperationalActor} from './operational/authz';
import {captureAsset,captureCheck,captureDB,clothingProfile} from './smart-capture';
import {capMatchEnabled,capWorkerReady} from './cap-match-scope';
import {passportAccess} from './shared-passport';
import {visionModel} from './vision-provider';
import type {CaptureAsset,ClothingProfile} from '@/lib/smart-capture/validation';
import {enqueueInvoice} from './invoice-worker';
import {setSelection,selectionKey,sourceManifest} from './capture-selection';
import {enqueueCaptureGarment} from './garment-capture';
import {garmentForCapture,garmentStatusForCapture,retryGarment} from './garment-queue';
import {mapConcurrent} from '@/lib/async-work';
import {resolveProductKnowledge} from '@/lib/passport/resolved';

import {classificationLaneEnabled, CLASSIFICATION_LANE} from './classification-lane';

export async function readCaptureRun(a:OperationalActor,id:string){
 const row=captureCheck(await captureDB().from('capture_runs').select('*').eq('id',id).eq('business_id',a.businessId).maybeSingle());
 if(!row)throw new AuthError('Capture run not found.',404);
 if(row.user_id!==a.userId){
  const p=row.mode==='product'&&row.profile_id?captureCheck(await captureDB().from('clothing_profiles').select('target_type,target_id').eq('id',row.profile_id).eq('business_id',a.businessId).maybeSingle()):null;
  if(!p||p.target_type!=='product')throw new AuthError('Capture run is private.',403);
  const {passportProfile}=await import('./shared-passport');await passportProfile(a,p.target_id,row.profile_id);
 }
 // Independent ownership checks must all succeed before any result is returned.
 // Bound database pressure while avoiding one network round trip per page in series.
 if(row.user_id===a.userId)await mapConcurrent(row.asset_ids as string[],4,assetId=>captureAsset(a,assetId));
 if(row.profile_id){const profile=row.user_id===a.userId?await clothingProfile(a,row.profile_id):captureCheck(await captureDB().from('clothing_profiles').select('revision,document').eq('id',row.profile_id).eq('business_id',a.businessId).single());row.current_profile_revision=profile.revision;const knowledge=resolveProductKnowledge(profile.document);row.suggestionCount=knowledge.fields.reduce((n,f)=>n+f.suggestions.length,0);row.reviewedCount=knowledge.fields.filter(f=>f.selected).length;}
 if(row.mode==='invoice'&&row.selection_key){const selected=captureCheck(await captureDB().from('capture_selections').select('revision').eq('business_id',a.businessId).eq('user_id',a.userId).eq('target_key',row.selection_key).maybeSingle());if(!selected||selected.revision!==row.selection_revision)return {...row,status:'stale',stage:'sources_changed',result:null};}
 {
  const job=await (row.mode==='product'?garmentStatusForCapture(row.id):garmentForCapture(row.id));
  // An expired owner is not a running model. Reads remain non-mutating; the
  // durable queue performs recovery and enforces its existing claim fencing.
  if(row.mode==='product'&&job?.status==='processing'&&(!job.lease_until||Date.parse(job.lease_until)<=Date.now()))return {...row,status:'queued',stage:'waiting_for_worker',attempts:job.attempts,result:{stages:job.stages}};
  if(job)return {...row,status:job.error==='sources_changed'?'stale':job.status==='needs_review'?'completed':job.status,stage:job.status==='queued'?'waiting_for_worker':job.status==='needs_review'?'review_required':job.stages?.at(-1)?.id||'analysing_details',started_at:job.started_at,attempts:job.attempts,error:job.error,result:{...(row.mode==='invoice'&&job.status==='needs_review'?job.output?.result:row.result),garmentJobId:job.id,stages:job.stages}};
 }
 return row;
}
export async function queueCapture(a:OperationalActor,body:{assetIds:string[];profileId?:string;selectionRevision?:number;scope?:string;requestId?:string;authorizeCapComparison?:boolean},reservedRunId?:string){
 if(!Array.isArray(body.assetIds)||!body.assetIds.length||body.assetIds.length>8||new Set(body.assetIds).size!==body.assetIds.length)throw new AuthError('Choose 1–8 distinct saved sources.',400);
 const assets=await Promise.all(body.assetIds.map(id=>captureAsset(a,id))),first=assets[0];
 if(assets.some(x=>x.status!=='stored'||x.entity_id!==first.entity_id||x.mode!==first.mode||x.target_id!==first.target_id||x.target_type!==first.target_type||x.line_id!==first.line_id)||new Set(assets.map(x=>x.page_id)).size!==assets.length)throw new AuthError('Use current pages of the same record only.',400);
 if(assets.reduce((n,x)=>n+x.expected_size,0)>50*1024*1024)throw new AuthError('Keep analysis below 50 MB.',413);
 if(assets.some(x=>x.expected_mime==='application/pdf')&&assets.length>1)throw new AuthError('Choose one complete PDF or page photos.',400);
 const profile=body.profileId?await clothingProfile(a,body.profileId):null;
 if(first.mode==='product'&&(!profile||profile.target_type!==first.target_type||profile.target_id!==first.target_id||profile.line_id!==first.line_id||profile.entity_id!==first.entity_id||assets.some(x=>!profile.document.assets.some((v:{asset_id:string})=>v.asset_id===x.id))))throw new AuthError('Attach these exact views to this item first.',400);
 if(first.mode==='invoice'&&profile)throw new AuthError('Invoice and product processing must stay separate.',400);
 // Order matters for invoice pagination. No perceptual deduplication across pages/items.
 const manifest=sourceManifest(assets);
 const scope=body.scope||'all';if(!['all','transport'].includes(scope)||first.mode==='product'&&scope!=='all')throw new AuthError('Unsupported re-read section.',400);
 const target={entity:first.entity_id,mode:first.mode,targetType:first.target_type,targetId:first.target_id,lineId:first.line_id||undefined};
 const selection=first.mode==='invoice'?await setSelection(a,target,body.assetIds,body.selectionRevision??0):null;
 if(profile&&body.assetIds.some(id=>!currentViews(profile.document).some(x=>x.asset_id===id)))throw new AuthError('Views changed; reload the current selection.',409);
 const capQuery = body.authorizeCapComparison === true;
 if(capQuery){
  if(!profile || first.mode !== 'product' || body.assetIds.length !== 1 || !capMatchEnabled(a.businessId, first.entity_id))
   throw new AuthError('Cap matching is unavailable for this source.',403);
  if(!await capWorkerReady(a.businessId,first.entity_id))throw new AuthError('The cap worker is offline or its setup is incomplete. Your photo remains saved.',503);
  if(profile.target_type==='product' && !(await passportAccess(a,profile.target_id)).canEdit)
   throw new AuthError('Item editing permission required.',403);
 }
 const profileShape=profile?{...(capQuery?{capQueryAssetId:first.id}:classificationLaneEnabled(a.businessId,first.entity_id,(profile.document as ClothingProfile).components.find(c=>c.role==='primary')?.category)?{classificationLane:CLASSIFICATION_LANE}:{}),category:profile.document.catalogue_kind,components:profile.document.components,views:body.assetIds.map(id=>currentViews(profile.document).find(a=>a.asset_id===id)!)}:null;
 if(body.requestId&&!/^[a-zA-Z0-9-]{1,64}$/.test(body.requestId))throw new AuthError('Invalid re-read identity.',400);
 const inputKey=createHash('sha256').update(JSON.stringify({business:a.businessId,user:a.userId,entity:first.entity_id,target:[first.target_type,first.target_id,first.line_id],assets:assets.map(x=>[x.id,x.page_id,x.version,(x.metadata as CaptureAsset).original.sha256]),category:profile?.document.catalogue_kind,profile:profile?.id,model:visionModel(),manifest,profileShape,scope,requestId:body.requestId||null,selectionRevision:selection?.revision,pipeline:first.mode==='product'?'surface-v1':'capture-v3-durable-invoice',schema:'1.0.0',vocabulary:'1.0.0'})).digest('hex');
 const existing=captureCheck(await captureDB().from('capture_runs').select('id').eq('business_id',a.businessId).eq('user_id',a.userId).eq('input_key',inputKey).maybeSingle());if(existing){const row=await readCaptureRun(a,existing.id);if(row.mode==='product')await enqueueCaptureGarment(a,row);else await enqueueInvoice(a,row);return readCaptureRun(a,existing.id);}
 const since=new Date(Date.now()-3600000).toISOString();
 const count=await captureDB().from('capture_runs').select('id',{head:true,count:'exact'}).eq('business_id',a.businessId).gte('created_at',since);if(count.error)throw new AuthError('Cannot check capture quota.',503);if((count.count||0)>=30)throw new AuthError('Hourly capture limit reached. Originals are saved; continue manually or retry later.',429);
 const id=reservedRunId||randomUUID();captureCheck(await captureDB().from('capture_runs').upsert({id,business_id:a.businessId,user_id:a.userId,entity_id:first.entity_id,mode:first.mode,asset_ids:body.assetIds,asset_manifest:manifest,profile_shape:profileShape,profile_id:profile?.id||null,profile_revision:profile?.revision||null,input_key:inputKey,selection_key:selection?selectionKey(target):null,selection_revision:selection?.revision||null,reread_scope:scope},{onConflict:'business_id,user_id,input_key',ignoreDuplicates:true}));
 const saved=captureCheck(await captureDB().from('capture_runs').select('id').eq('business_id',a.businessId).eq('user_id',a.userId).eq('input_key',inputKey).single());const row=await readCaptureRun(a,saved.id);if(row.mode==='product')await enqueueCaptureGarment(a,row);else await enqueueInvoice(a,row);return readCaptureRun(a,saved.id);
}
export async function retryCapture(a:OperationalActor,id:string){
 const row=await readCaptureRun(a,id),job=await garmentForCapture(id);
 if(row.user_id!==a.userId)throw new AuthError('Only the originating operator may retry this analysis.',403);
 if(job){if(['failed','needs_review'].includes(job.status)&&job.attempts>=3)throw new AuthError('Three attempts used. Saved originals remain available for manual review.',429);
 if(job.error==='sources_changed')throw new AuthError('Sources changed; read the current saved selection.',409);
 if(!await retryGarment(a.businessId,job.id)&&!['queued','processing'].includes(job.status))throw new AuthError('Analysis is not retryable. Partial-stage retries require migration 041; saved results remain available.',409);
 }else if(row.mode==='product')await enqueueCaptureGarment(a,row);else await enqueueInvoice(a,row);
 return readCaptureRun(a,id);
}
