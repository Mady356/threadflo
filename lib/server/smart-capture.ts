import {inspectCapturePDF} from './capture-pdf';
import {seesBuyingPrices} from '@/lib/buying-prices';
import {captureRequestCheck} from './capture-request';
import {createHash,randomUUID} from 'node:crypto';
import sharp from 'sharp';
import {AuthError} from './auth';
import {requireOperationalActor,type OperationalActor} from './operational/authz';
import {UUID} from './sales-workspace';
import {assertCaptureAccess} from './capture-access';
import {createSupabaseAdminClient} from '@/lib/supabase/admin';
import {EVIDENCE_BUCKET} from './vision-storage';
import {sniffedMime} from './invoice-upload';
import {validateCapture,validateProfile,registry,type CaptureAsset,type ClothingProfile} from '@/lib/smart-capture/validation';
export const captureDB=()=>createSupabaseAdminClient();
export function captureCheck<T>(r:{data:T;error:unknown}):NonNullable<T>{if(r.error)throw new AuthError('Capture storage unavailable. Check migration 030 and retry; the original is not replaced.',503);return r.data as NonNullable<T>;}
export async function captureActor(request:Request){if(request.method!=='GET'&&request.headers.get('origin')&&request.headers.get('origin')!==new URL(request.url).origin)throw new AuthError('Request not allowed',403);return requireOperationalActor();}
export async function captureScope(a:OperationalActor,entity:string,mode:string){
 await assertCaptureAccess(captureDB(),a,entity,mode);
}
export type CaptureTarget={entity:string;mode:'invoice'|'product';targetType:'draft'|'product';targetId:string;lineId?:string};
export async function captureTarget(a:OperationalActor,t:CaptureTarget){
 return captureRequestCheck(a,JSON.stringify([t.entity,t.mode,t.targetType,t.targetId,t.lineId||null]),()=>validateCaptureTarget(a,t));
}
async function validateCaptureTarget(a:OperationalActor,t:CaptureTarget){
 if(!['invoice','product'].includes(t.mode)||!['draft','product'].includes(t.targetType)||typeof t.targetId!=='string'||!t.targetId||t.targetId.length>160||String(t.lineId||'').length>160)throw new AuthError('Invalid capture target.',400);
 await captureScope(a,t.entity,t.mode);
 if(t.targetType==='product'){
  const p=captureCheck(await captureDB().from('products').select('id,current_entity_id').eq('id',t.targetId).eq('business_group_id',a.businessGroupId).maybeSingle());
  if(!p||p.current_entity_id!==t.entity)throw new AuthError('Product not found in this branch.',404);
 }
 // Draft captures are private to their authenticated creator until explicitly linked.
}
export async function captureAsset(a:OperationalActor,id:string,readRecordedInvoice=false){
 if(!UUID.test(id))throw new AuthError('Invalid asset.',400);
 const row=captureCheck(await captureDB().from('capture_assets').select('*').eq('id',id).eq('business_id',a.businessId).maybeSingle());if(!row)throw new AuthError('Asset not found.',404);
 if(row.removal_requested_at)throw new AuthError('This draft-only photo was selected for permanent deletion.',410);
 if(row.target_type==='draft'&&row.mode==='product'){
  // Migration 038 binds a provisional profile without rewriting source identity.
  const linked=await captureDB().from('product_profile_bindings').select('profile_id,product_id,entity_id').eq('business_id',a.businessId).eq('draft_id',row.target_id).eq('line_id',row.line_id).maybeSingle();
  if(linked.data){const profile=captureCheck(await captureDB().from('clothing_profiles').select('document').eq('id',linked.data.profile_id).eq('business_id',a.businessId).maybeSingle());if(profile?.document.assets.some((v:{asset_id:string})=>v.asset_id===row.id)){await captureTarget(a,{entity:linked.data.entity_id,mode:'product',targetType:'product',targetId:linked.data.product_id,lineId:row.line_id});return {...row,target_type:'product',target_id:linked.data.product_id};}}
 }
 await captureTarget(a,{entity:row.entity_id,mode:row.mode,targetType:row.target_type,targetId:row.target_id,lineId:row.line_id});
 if(row.target_type==='draft'&&row.user_id!==a.userId){
  if(!readRecordedInvoice||row.mode!=='invoice'||row.status!=='stored'||!UUID.test(row.target_id))throw new AuthError('Asset not found.',404);
  const receipt=captureCheck(await captureDB().from('purchase_invoice_receipts').select('document')
   .eq('business_id',a.businessId).eq('business_group_id',a.businessGroupId).eq('draft_id',row.target_id)
   .eq('received_by',row.user_id).in('stage',['received','posted']).maybeSingle());
  const doc=receipt?.document;
  let pages:{url?:string}[]=[];
  try{const parsed=JSON.parse(String(doc?.h?.capture_pages||'[]'));if(Array.isArray(parsed))pages=parsed;}catch{/* The canonical source URL may still identify an older single-page receipt. */}
  const path='/api/capture/assets/'+id;
  if(doc?.h?.company_entity_id!==row.entity_id||
   ![doc?.sourceUrl,...pages.map(page=>page?.url)].some(url=>typeof url==='string'&&url.split('?')[0]===path))
   throw new AuthError('Asset not found.',404);
 }
 // The supplier's bill shows what was paid. Staff photograph it; once the purchase is saved it is the owner's and managers'.
 if(row.mode==='invoice'&&row.target_type==='draft'&&!seesBuyingPrices(a.role)&&UUID.test(row.target_id)){
  const saved=await captureDB().from('purchase_invoice_receipts').select('draft_id').eq('business_id',a.businessId).eq('draft_id',row.target_id).eq('stage','posted').maybeSingle();
  if(saved.error)throw new AuthError('Could not check this photo. Retry.',503);
  if(saved.data)throw new AuthError('Asset not found.',404);
 }
 return row;
}
export async function beginCapture(a:OperationalActor,body:CaptureTarget&{size:number;mime:string;method:string;pageId?:string;version?:number;resumeId?:string}){
 await captureTarget(a,body);if(!Number.isInteger(body.size)||body.size<=0||body.size>25*1024*1024||!['image/jpeg','image/png','image/webp',...(body.mode==='invoice'?['application/pdf']:[])].includes(body.mime))throw new AuthError('Choose a JPEG, PNG, WebP or invoice PDF up to 25 MB.',400);
 if(!['upload','video_frame','camera_still'].includes(body.method))throw new AuthError('Invalid capture method.',400);
 if(body.resumeId){const existing=await captureAsset(a,body.resumeId);if(existing.status!=='uploading'||existing.mode!==body.mode||existing.expected_size!==body.size||existing.expected_mime!==body.mime||existing.entity_id!==body.entity||existing.target_id!==body.targetId||existing.target_type!==body.targetType||(existing.line_id||null)!==(body.lineId||null))throw new AuthError('Upload reservation changed.',409);
  const signed=await captureDB().storage.from(EVIDENCE_BUCKET).createSignedUploadUrl(existing.original_path,{upsert:false});if(signed.error||!signed.data)throw new AuthError('Upload could not be renewed.',503);
  return {id:existing.id,path:existing.original_path,token:signed.data.token,bucket:EVIDENCE_BUCKET,pageId:existing.page_id,version:existing.version};}
 const id=randomUUID(),path=`business/${a.businessId}/capture/${id}/original`,pageId=body.pageId&&UUID.test(body.pageId)?body.pageId:randomUUID();
 const version=body.version??1;if(!Number.isInteger(version)||version<1||version>1000)throw new AuthError('Invalid page version.',400);
 const prior=body.pageId?captureCheck(await captureDB().from('capture_assets').select('version,target_type,target_id,line_id,entity_id,mode').eq('business_id',a.businessId).eq('user_id',a.userId).eq('page_id',pageId).order('version',{ascending:false}).limit(1)):[];
 if(prior.length?(version!==prior[0].version+1||prior[0].target_type!==body.targetType||prior[0].target_id!==body.targetId||prior[0].line_id!==(body.lineId||null)||prior[0].entity_id!==body.entity||prior[0].mode!==body.mode):version!==1)throw new AuthError('Page version or target changed; reload before retaking.',409);
 const reserved=captureCheck(await captureDB().rpc('reserve_capture_asset',{p_record:{id,business_id:a.businessId,user_id:a.userId,entity_id:body.entity,mode:body.mode,target_id:body.targetId,target_type:body.targetType,line_id:body.lineId||null,page_id:pageId,version,capture_method:body.method,original_path:path,expected_size:body.size,expected_mime:body.mime}}));if(!reserved)throw new AuthError('Daily capture limit reached (200 sources / 1 GB). Continue manually; saved sources are retained.',429);
 const signed=await captureDB().storage.from(EVIDENCE_BUCKET).createSignedUploadUrl(path,{upsert:false});if(signed.error||!signed.data)throw new AuthError('Could not prepare private upload.',503);
 return {id,path,token:signed.data.token,bucket:EVIDENCE_BUCKET,pageId,version};
}
export async function sourceBytes(a:OperationalActor,row:Awaited<ReturnType<typeof captureAsset>>){
 const {data,error}=await captureDB().storage.from(EVIDENCE_BUCKET).download(row.original_path);if(error||!data)throw new AuthError('Original has not reached storage. Retry the same upload.',409);if(data.size>25*1024*1024)throw new AuthError('Stored original exceeds the limit.',413);return Buffer.from(await data.arrayBuffer());
}
export async function finishCapture(a:OperationalActor,id:string){
 const row=await captureAsset(a,id);if(row.status==='stored')return row;
 const bytes=await sourceBytes(a,row),mime=sniffedMime(bytes);if(mime!==row.expected_mime||bytes.length!==row.expected_size)throw new AuthError('Uploaded file does not match its declared type or size.',400);
 let pageCount:number|null=null,pdfIssue:string|null=null;
 const pdf=mime==='application/pdf';let width:number|null=null,height:number|null=null,orientation:number|null=null;
 if(!pdf){const meta=await sharp(bytes,{limitInputPixels:60_000_000,failOn:'error'}).metadata();width=meta.width||null;height=meta.height||null;orientation=meta.orientation||1;if(!width||!height)throw new AuthError('Photo cannot be decoded.',400);}
 else {try{pageCount=await inspectCapturePDF(bytes);}catch(e){pdfIssue=e instanceof Error?e.message:'PDF cannot be analysed';}}
 const hash=createHash('sha256').update(bytes).digest('hex');
 const metadata:CaptureAsset={schema_version:'1.0.0',asset_id:id,organisation_id:a.businessId,mode:row.mode,origin:row.capture_method==='upload'?'upload':'camera',original:{storage_key:row.original_path,sha256:hash,byte_size:bytes.length,mime_type:mime!,width_px:width,height_px:height},original_page_count:pageCount,created_at:row.created_at,created_by_user_id:row.user_id,derivatives:[],quality_findings:pdfIssue?[{task:"invoice_readability",issue:"low_detail",severity:"blocking_for_analysis",bbox:null,message:pdfIssue}]:[]};
 // Preserve the acquired bytes first. Derivative failure must never erase a stored photo.
 validateCapture(metadata);captureCheck(await captureDB().from('capture_assets').update({status:'stored',metadata,orientation}).eq('id',id).eq('status','uploading'));
 return {...row,status:'stored',metadata,orientation};
}
export async function deriveCapture(a:OperationalActor,id:string){
 return deriveStoredCapture(a,await captureAsset(a,id));
}

/** The caller must authorize the exact immutable asset before deriving from its original. */
export async function deriveStoredCapture(a:OperationalActor,row:Awaited<ReturnType<typeof captureAsset>>){
 const id=row.id;
 if(row.business_id!==a.businessId||row.removal_requested_at)throw new AuthError('Source unavailable.',404);
 if(row.status!=='stored')throw new AuthError('Save the source before processing.',409);
 const meta=row.metadata as CaptureAsset;
 if(meta.original.mime_type==='application/pdf'||meta.derivatives.some(d=>d.purpose==='oriented_source'))return row;
 const bytes=await sourceBytes(a,row),sourceMeta=await sharp(bytes,{limitInputPixels:60_000_000}).metadata();const uprightMime=sourceMeta.hasAlpha?'image/png':'image/jpeg';const frame=sharp(bytes,{limitInputPixels:60_000_000}).rotate();const upright=await (sourceMeta.hasAlpha?frame.png():frame.jpeg({quality:98,chromaSubsampling:'4:4:4'})).toBuffer();
 const outputs=[{purpose:'oriented_source' as const,bytes:upright,operations:['orientation'] as const},{purpose:'analysis' as const,bytes:await sharp(upright).resize({width:2400,height:2400,fit:'inside',withoutEnlargement:true}).jpeg({quality:94}).toBuffer(),operations:['resize'] as const},{purpose:'thumbnail' as const,bytes:await sharp(upright).resize({width:480,height:480,fit:'inside',withoutEnlargement:true}).jpeg({quality:90}).toBuffer(),operations:['resize'] as const}];
 const derivatives:CaptureAsset['derivatives']=[...meta.derivatives];
 for(const o of outputs){if(derivatives.some(d=>d.purpose===o.purpose))continue;const m=await sharp(o.bytes).metadata(),hash=createHash('sha256').update(o.bytes).digest('hex'),path=`business/${a.businessId}/capture/${id}/${o.purpose}-${hash.slice(0,16)}`;const {error}=await captureDB().storage.from(EVIDENCE_BUCKET).upload(path,o.bytes,{contentType:o.purpose==='oriented_source'?uprightMime:'image/jpeg',upsert:false});if(error&&!/already exists|duplicate/i.test(error.message))throw new AuthError('Original saved; derivative processing needs retry.',503);derivatives.push({derivative_id:`${id}-${o.purpose}`,purpose:o.purpose,file:{storage_key:path,sha256:hash,byte_size:o.bytes.length,mime_type:o.purpose==='oriented_source'?uprightMime:'image/jpeg',width_px:m.width!,height_px:m.height!},operations:[...o.operations],pipeline_version:'capture-v2.1',map_to_oriented_source:{kind:'identity',matrix3x3:null,map_storage_key:null,source_page_number:null,note:'Normalised coordinates refer to the full upright frame. No crop, paper enhancement or colour calibration.'}});}
 const next=validateCapture({...meta,derivatives});const saved=captureCheck(await captureDB().from('capture_assets').update({metadata:next}).eq('id',id).eq('metadata',JSON.stringify(meta)).select('id').maybeSingle());if(!saved){
  const current=captureCheck(await captureDB().from('capture_assets').select('*').eq('id',id).eq('business_id',a.businessId).is('removal_requested_at',null).maybeSingle());
  if(!current)throw new AuthError('Source unavailable.',404);
  return current;
 }
 return {...row,metadata:next};
}
export async function clothingProfile(a:OperationalActor,id:string){
 const row=captureCheck(await captureDB().from('clothing_profiles').select('*').eq('id',id).eq('business_id',a.businessId).maybeSingle());if(!row)throw new AuthError('Profile not found.',404);await captureTarget(a,{entity:row.entity_id,mode:'product',targetType:row.target_type,targetId:row.target_id,lineId:row.line_id});if(row.target_type==='draft'&&row.user_id!==a.userId)throw new AuthError('Private draft profile.',403);return {...row,document:validateProfile(row.document)};
}
export async function createClothingProfile(a:OperationalActor,t:CaptureTarget,category:string){
 await captureTarget(a,t);if(t.mode!=='product'||!t.lineId)throw new AuthError('Choose the exact product or draft line.',400);
 if(!(category in registry.category_regions))throw new AuthError('Choose a supported category.',400);
 const existing=captureCheck(await captureDB().from('clothing_profiles').select('id').eq('business_id',a.businessId).eq('entity_id',t.entity).eq('target_type',t.targetType).eq('target_id',t.targetId).eq('line_id',t.lineId).maybeSingle());if(existing)return clothingProfile(a,existing.id);
 const id=randomUUID(),cat=category as ClothingProfile['components'][number]['category'];
 // A draft line is not a physical piece. Keep enrichment isolated until a domain
 // operation explicitly links this pending design to a verified item identity.
 const document:ClothingProfile={schema_version:'1.0.0',vocabulary_version:'1.0.0',profile_id:id,revision:1,subject:{organisation_id:a.businessId,item_id:t.targetType==='draft'?`draft:${t.targetId}:${t.lineId}`:t.targetId,scope:'design',variant_id:null,lot_id:null,piece_id:null},catalogue_kind:cat,components:[{component_id:'main',category:cat,role:'primary',label:cat,region_slots:registry.category_regions[cat].map((kind:string)=>({region_id:kind,kind:kind as ClothingProfile['components'][number]['region_slots'][number]['kind'],label:kind.replaceAll('_',' ')}))}],assets:[],evidence:[],analysis_runs:[],observations:[],review_events:[]};
 validateProfile(document);captureCheck(await captureDB().from('clothing_profiles').insert({id,business_id:a.businessId,user_id:a.userId,entity_id:t.entity,target_type:t.targetType,target_id:t.targetId,line_id:t.lineId,document}));return clothingProfile(a,id);
}
export async function saveProfile(a:OperationalActor,row:Awaited<ReturnType<typeof clothingProfile>>,document:ClothingProfile){validateProfile(document);const ok=captureCheck(await captureDB().rpc('save_clothing_profile',{p_business:a.businessId,p_id:row.id,p_revision:row.revision,p_document:document}));if(!ok)throw new AuthError('Profile changed. Reload before reviewing; your selection has not been applied.',409);return clothingProfile(a,row.id);}
