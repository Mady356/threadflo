import {captureDB,captureCheck,captureTarget,captureAsset,finishCapture,beginCapture,type CaptureTarget} from './smart-capture';
import {AuthError} from './auth';
import type {OperationalActor} from './operational/authz';
import {queueCapture,readCaptureRun} from './capture-runs';
import {readSelection} from './capture-selection';
import {visionModel} from './vision-provider';
import {EVIDENCE_BUCKET} from './vision-storage';
import {mapConcurrent} from '@/lib/async-work';
import {validPurchaseBranch} from '@/lib/threadflo/purchase-branch';
import {perfSpan} from './performance';
import {noteInvoice} from '@/lib/observability/hooks';

export type IngestionFile={name:string;mime:string;size:number};
export type Ingestion={id:string;business_id:string;user_id:string;target:CaptureTarget;descriptors:IngestionFile[];asset_ids:string[];upload_status:string;created_at:string;source_ready_at:string|null;queued_at:string|null;error:string|null};
export async function ingestionFor(a:OperationalActor,id:string):Promise<Ingestion>{
 if(!validPurchaseBranch(id))throw new AuthError('Ingestion not found.',404);
 const r=captureCheck(await captureDB().from('invoice_ingestions').select('*').eq('id',id).eq('business_id',a.businessId).eq('user_id',a.userId).maybeSingle());
 if(!r)throw new AuthError('Ingestion not found.',404);
 await captureTarget(a,r.target);return r;
}
export async function reserveIngestion(a:OperationalActor,body:{id:string;target:CaptureTarget;files:IngestionFile[]}){
 if(!validPurchaseBranch(body.id)||body.target?.mode!=='invoice'||body.target?.targetType!=='draft'||body.target.lineId)throw new AuthError('Invalid invoice ingestion.',400);
 const files=body.files;
 if(!Array.isArray(files)||!files.length||files.length>8||files.some(f=>!f||typeof f.name!=='string'||f.name.length>160||!Number.isInteger(f.size)||f.size<=0||f.size>25*1024*1024||!['image/jpeg','image/png','image/webp','application/pdf'].includes(f.mime))||files.reduce((n,f)=>n+f.size,0)>50*1024*1024||files.some(f=>f.mime==='application/pdf')&&files.length!==1)throw new AuthError('Choose one PDF or up to eight ordered page photos, 25 MB each / 50 MB total.',400);
 await captureTarget(a,body.target);
 const {data,error}=await captureDB().rpc('reserve_invoice_ingestion',{p_id:body.id,p_business:a.businessId,p_user:a.userId,p_target:body.target,p_files:files,p_model:visionModel()});
 if(error||!data)throw new AuthError('Could not reserve invoice ingestion. Check migration 050; retained originals are unchanged.',409);
 const row=data as Ingestion & {replayed?:boolean};
 const sessions=await mapConcurrent(row.asset_ids,2,async id=>{
  let asset=await captureAsset(a,id);
  // A prior transfer may have succeeded even when its acknowledgement was lost.
  if(row.replayed&&asset.status!=='stored'&&!(await captureDB().storage.from(EVIDENCE_BUCKET).info(asset.original_path)).error)asset=await finishCapture(a,id);
  if(asset.status==='stored')return {id,pageId:asset.page_id,version:asset.version,uploaded:true};
  return {...await beginCapture(a,{...row.target,resumeId:id,size:asset.expected_size,mime:asset.expected_mime,method:'upload'}),uploaded:false};
 });
 if(row.upload_status!=='ready')captureCheck(await captureDB().from('invoice_ingestions').update({upload_status:'uploading',error:null}).eq('id',row.id).eq('business_id',a.businessId).neq('upload_status','ready'));
 await noteInvoice(a,'invoice.upload_started',row.id,{fileCount:files.length});
 return {id:row.id,documentId:row.id,extractionId:row.id,uploadSessionId:row.id,uploadStatus:row.upload_status==='ready'?'ready':'uploading',sessions};
}

/** Safe to replay after lost responses/restarts. No original bytes from the browser. */
export async function finalizeIngestion(a:OperationalActor,id:string){
 const row=await ingestionFor(a,id),db=captureDB();
 if(row.queued_at){await noteInvoice(a,'invoice.upload_completed',id);return readCaptureRun(a,row.id);}
 const existing=captureCheck(await db.from('capture_runs').select('id').eq('id',id).eq('business_id',a.businessId).eq('user_id',a.userId).maybeSingle());
 if(existing){
  const run=await readCaptureRun(a,id);
  const {enqueueInvoice}=await import('./invoice-worker');await enqueueInvoice(a,run);
  captureCheck(await db.from('invoice_ingestions').update({queued_at:new Date().toISOString(),error:null}).eq('id',id).eq('business_id',a.businessId));
  return run;
 }
 try{
  const assets=await perfSpan('source_verification',()=>mapConcurrent(row.asset_ids,2,asset=>finishCapture(a,asset)));
  const now=new Date().toISOString();
  captureCheck(await db.from('vision_documents').update({persistence_status:'ready',files:assets.map((x,i)=>({path:x.original_path,name:row.descriptors[i].name,mime:x.expected_mime,size:x.expected_size,hash:x.metadata.original.sha256}))}).eq('id',id).eq('business_id',a.businessId));
  captureCheck(await db.from('invoice_ingestions').update({upload_status:'ready',source_ready_at:row.source_ready_at||now,error:null}).eq('id',id).eq('business_id',a.businessId).eq('user_id',a.userId));
  await noteInvoice(a,'invoice.upload_completed',id);
  const selection=await readSelection(a,row.target);
  const run=await perfSpan('extraction_queued',()=>queueCapture(a,{assetIds:row.asset_ids,selectionRevision:selection.revision,requestId:id},id));
  captureCheck(await db.from('invoice_ingestions').update({queued_at:new Date().toISOString(),error:null}).eq('id',id).eq('business_id',a.businessId));
  console.info('[invoice-ingestion]',{id,event:'extraction_queued',reservationToQueueMs:Date.now()-Date.parse(row.created_at)});
  return run;
 }catch(e){
  // Never downgrade a verified source when enqueue/provider configuration fails.
  await db.from('invoice_ingestions').update({upload_status:'failed'}).eq('id',id).eq('business_id',a.businessId).neq('upload_status','ready');
  await db.from('invoice_ingestions').update({error:'Source verification or queue handoff needs retry.',next_check_at:new Date(Date.now()+30000).toISOString()}).eq('id',id).eq('business_id',a.businessId).is('queued_at',null);
  await noteInvoice(a,'invoice.upload_failed',id,undefined,e);
  throw e;
 }
}
export async function ingestionStatus(a:OperationalActor,id:string){
 const row=await ingestionFor(a,id);
 const run=row.queued_at?await readCaptureRun(a,id):null;
 const legacy=captureCheck(await captureDB().from('document_extractions').select('normalized_extraction_json').eq('id',id).eq('business_id',a.businessId).maybeSingle());
 return {id,documentId:id,extractionId:id,uploadStatus:row.upload_status,extractionStatus:run?.status||'waiting_for_source',stage:run?.stage||'waiting_for_source',result:run?.result||null,normalized_extraction_json:legacy?.normalized_extraction_json||null,error:run?.error||row.error,
  document:{id,files:row.descriptors.map((f,i)=>({name:f.name,mime:f.mime,url:`/api/capture/assets/${row.asset_ids[i]}`}))},
  pages:row.descriptors.map((f,i)=>({id:row.asset_ids[i],pageId:row.asset_ids[i],version:1,url:`/api/capture/assets/${row.asset_ids[i]}`,name:f.name,mime:f.mime})),
  timings:{reservedAt:row.created_at,sourceReadyAt:row.source_ready_at,queuedAt:row.queued_at,providerStages:run?.result?.stages||[]}};
}

/** Supervised worker recovery: inspect private object presence before downloading.
 * GET status remains read-only; waiting for bytes never consumes an OCR attempt. */
export async function recoverInvoiceIngestions(limit=4){
 const db=captureDB();
 const rows=captureCheck(await db.from('invoice_ingestions').select('*').is('queued_at',null).lte('next_check_at',new Date().toISOString()).order('next_check_at').limit(limit)) as Ingestion[];
 const {workerActor}=await import('./garment-capture');
 const {dispatchInvoiceRun}=await import('./invoice-dispatch');
 for(const row of rows){
  await db.from('invoice_ingestions').update({next_check_at:new Date(Date.now()+30000).toISOString()}).eq('id',row.id);
  try{
   const actor=await workerActor({business_id:row.business_id,job_input:{userId:row.user_id}});
   const assets=await mapConcurrent(row.asset_ids,2,id=>captureAsset(actor,id));
   const present=await mapConcurrent(assets,2,async asset=>asset.status==='stored'||!(await db.storage.from(EVIDENCE_BUCKET).info(asset.original_path)).error);
   if(present.some(v=>!v))continue;
   await dispatchInvoiceRun(await finalizeIngestion(actor,row.id));
   await noteInvoice(actor,'invoice.processing_retried',row.id);
  }catch{console.info('[invoice-ingestion]',{id:row.id,event:'recovery_pending'});}
 }
}
