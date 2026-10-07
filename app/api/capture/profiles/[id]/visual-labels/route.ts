import {randomUUID} from 'node:crypto';
import {NextResponse} from 'next/server';
import {captureActor,clothingProfile,saveProfile} from '@/lib/server/smart-capture';
import {captureBody,captureError} from '@/lib/server/capture-http';
import {getGarmentJob} from '@/lib/server/garment-queue';
import {passportAccess} from '@/lib/server/shared-passport';
import {acceptedProjection,validateProfile} from '@/lib/smart-capture/validation';
import {AuthError} from '@/lib/server/auth';
import type {Decomposition} from '@/lib/visual-decomposition/contracts';
import type {ClothingProfile} from '@/lib/smart-capture/validation';
type Context={params:Promise<{id:string}>};
async function context(request:Request,id:string){const actor=await captureActor(request),row=await clothingProfile(actor,id);if(row.target_type==='product'&&!(await passportAccess(actor,row.target_id)).canEdit)throw new AuthError('Review permission required.',403);return {actor,row};}
async function analysis(business:string,profileId:string,runId:string,assetId:string){const job=await getGarmentJob(runId);if(!job||job.business_id!==business||job.job_input.profileId!==profileId)throw new AuthError('Evidence unavailable.',404);const result=job.output?.views?.[assetId] as Decomposition|undefined;if(!result?.surfaceAnalysis)throw new AuthError('Surface evidence unavailable.',404);return result;}
export async function GET(request:Request,{params}:Context){try{const {actor,row}=await context(request,(await params).id),sources=[];for(const ref of row.document.visual_evidence||[]){const raw=await analysis(actor.businessId,row.id,ref.run_id,ref.asset_id);sources.push({...ref,regions:raw.regions.filter(r=>!r.model.id.includes('sam2')).map(r=>({id:r.id,label:r.label,box:r.bboxNormalized})),hypotheses:raw.surfaceAnalysis?.hypotheses});}return NextResponse.json({sources},{headers:{'Cache-Control':'private, no-store'}});}catch(e){return captureError(e);}}
export async function POST(request:Request,{params}:Context){try{
 const {actor,row}=await context(request,(await params).id),body=await captureBody(request);
 if(body.revision!==row.revision)throw new AuthError('Profile changed; reload before reviewing.',409);
 const observation=row.document.observations.find((o:ClothingProfile['observations'][number])=>o.observation_id===body.observationId);
 if(body.observationId==='category'?row.document.catalogue_kind==='unknown':!observation||!Array.from(acceptedProjection(row.document).values()).some(o=>o.observation_id===body.observationId))throw new AuthError('Review the catalogue value first.',400);
 const ref=row.document.visual_evidence?.find((e:NonNullable<ClothingProfile['visual_evidence']>[number])=>e.run_id===body.runId&&e.asset_id===body.assetId);if(!ref)throw new AuthError('Unknown source.',400);
 const raw=await analysis(actor.businessId,row.id,body.runId,body.assetId);
 if(!['KNOWN','UNKNOWN','NOT_VISIBLE','NOT_APPLICABLE','UNLABELED'].includes(body.state))throw new AuthError('Choose an evidence state.',400);
 if(body.state==='KNOWN'&&(!raw.regions.some(r=>r.id===body.regionId)||body.visualOnlyConfirmed!==true))throw new AuthError('Select a visible region and confirm appearance-only evidence.',400);
 const p=structuredClone(row.document);p.visual_label_reviews||=[];p.visual_label_reviews.push({id:randomUUID(),observation_id:body.observationId,asset_id:body.assetId,region_id:body.state==='KNOWN'?body.regionId:null,run_id:body.runId,state:body.state,label_source:'human_visual_review',actor_id:actor.userId,at:new Date().toISOString()});p.revision++;
 const saved=await saveProfile(actor,row,validateProfile(p));return NextResponse.json({profile:saved.document});
}catch(e){return captureError(e);}}
