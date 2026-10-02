import {randomUUID} from 'node:crypto';
import {NextResponse} from 'next/server';
import {AuthError} from '@/lib/server/auth';
import {captureActor,captureAsset,clothingProfile,saveProfile,captureDB,captureCheck} from '@/lib/server/smart-capture';
import {captureBody,captureError} from '@/lib/server/capture-http';
import {reviewCandidate,catalogueSelections,appendManual,extendStructure} from '@/lib/smart-capture/profile';
import type {ClothingProfile} from '@/lib/smart-capture/validation';
import {passportAccess} from '@/lib/server/shared-passport';
export const runtime='nodejs';
type Context={params:Promise<{id:string}>};
export async function GET(request:Request,{params}:Context){try{const a=await captureActor(request),row=await clothingProfile(a,(await params).id);const runs=captureCheck(await captureDB().from('capture_runs').select('id,status').eq('profile_id',row.id).eq('business_id',a.businessId).eq('user_id',a.userId).order('created_at',{ascending:false}).limit(1));return NextResponse.json({id:row.id,profile:row.document,run:runs[0]||null,selected:catalogueSelections(row.document)},{headers:{'Cache-Control':'no-store'}});}catch(e){return captureError(e);}}
export async function POST(request:Request,{params}:Context){try{
 const a=await captureActor(request),row=await clothingProfile(a,(await params).id),body=await captureBody(request);
 if(row.target_type==='product'&&!(await passportAccess(a,row.target_id)).canEdit)throw new AuthError('Catalogue editing is not permitted.',403);
 if(body.revision!==row.revision)throw new AuthError('Profile changed; reload before reviewing.',409);
 let document:ClothingProfile;
 if(body.action==='attach'){
  const asset=await captureAsset(a,body.assetId);
  if(asset.status!=='stored'||asset.mode!=='product'||asset.entity_id!==row.entity_id||asset.target_type!==row.target_type||asset.target_id!==row.target_id||asset.line_id!==row.line_id)throw new AuthError('Photo belongs to another item or line.',403);
  document=structuredClone(row.document);
  const componentId=body.componentId||'main';if(!document.components.some(c=>c.component_id===componentId))throw new AuthError('Choose an existing component.',400);
  if(!document.assets.some(v=>v.asset_id===asset.id))document.assets.push({asset_id:asset.id,kind:'image',origin:asset.capture_method==='video_frame'?'store_capture':'store_upload',roles:[body.role],component_ids:[componentId],asset_version:String(asset.version)});
  document.revision++;
 }else if(body.action==='correct'){
  const original=row.document.observations.find((o:{observation_id:string})=>o.observation_id===body.observationId);if(!original)throw new AuthError('Candidate unavailable.',404);
  const id=randomUUID(),at=new Date().toISOString();
  document=appendManual(row.document,{target:original.target,attribute_key:original.attribute_key,availability:'value',value:body.value,basis:'staff_observed',note:`Staff corrected suggestion: ${original.raw_text||original.attribute_key}`},a.userId,id,at);
  document.observations[document.observations.length-1].supersedes_observation_id=original.observation_id;
  document=reviewCandidate(document,{revision:document.revision,action:'accept',observationId:id},a.userId,randomUUID(),at);document.revision=row.revision+1;
 }else if(body.action==='accept_selected'){
  if(!Array.isArray(body.observationIds)||!body.observationIds.length||body.observationIds.length>20)throw new AuthError('Select 1–20 suggestions.',400);
  document=row.document;
  const keys=new Set<string>();for(const id of body.observationIds){const candidate=document.observations.find((o:{observation_id:string})=>o.observation_id===id);if(!candidate)throw new AuthError('Candidate unavailable.',404);const key=JSON.stringify([candidate.target,candidate.attribute_key]);if(keys.has(key))throw new AuthError('Choose one value per detail.',400);keys.add(key);document=reviewCandidate(document,{revision:document.revision,action:'accept',observationId:id},a.userId,randomUUID(),new Date().toISOString());}document.revision=row.revision+1;
 }else if(body.action==='component'||body.action==='region')document=extendStructure(row.document,body,randomUUID());
 else if(body.action==='manual')document=appendManual(row.document,body,a.userId,randomUUID(),new Date().toISOString());
 else document=reviewCandidate(row.document,body,a.userId,randomUUID(),new Date().toISOString());
 const saved=await saveProfile(a,row,document);return NextResponse.json({id:saved.id,profile:saved.document,selected:catalogueSelections(saved.document)});
 }catch(e){return captureError(e);}}
