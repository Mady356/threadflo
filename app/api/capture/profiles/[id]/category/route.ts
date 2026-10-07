import {NextResponse} from 'next/server';
import {captureActor,clothingProfile,captureDB,captureCheck,saveProfile} from '@/lib/server/smart-capture';
import {captureBody,captureError} from '@/lib/server/capture-http';
import {passportAccess} from '@/lib/server/shared-passport';
import {garmentForCapture} from '@/lib/server/garment-queue';
import {garmentMapping} from '@/lib/smart-capture/garment-mapping';
import {confirmCategory} from '@/lib/smart-capture/category-review';
import {analysisViews} from '@/lib/smart-capture/views';
import type {Decomposition} from '@/lib/visual-decomposition/contracts';
import {AuthError} from '@/lib/server/auth';
import {UUID} from '@/lib/server/sales-workspace';
type Context={params:Promise<{id:string}>};
async function context(request:Request,id:string){
 const actor=await captureActor(request),row=await clothingProfile(actor,id);
 const runs=captureCheck(await captureDB().from('capture_runs').select('id,asset_ids').eq('business_id',actor.businessId).eq('profile_id',row.id).eq('mode','product').order('created_at',{ascending:false}).limit(1));
 const job=runs[0]?await garmentForCapture(runs[0].id):null;
 if(job&&(job.business_id!==actor.businessId||job.job_input.profileId!==row.id))throw new AuthError('Analysis scope mismatch.',403);
 const active=new Set(analysisViews(row.document).map(a=>a.asset_id));
 const views=Object.fromEntries(Object.entries(job?.error==='sources_changed'?{}:job?.output?.views||{}).filter(([id])=>active.has(id)&&runs[0]?.asset_ids.includes(id))) as Record<string,Decomposition>;
 return {actor,row,job,views};
}
export async function GET(request:Request,{params}:Context){try{
 const {row,views}=await context(request,(await params).id);
 const suggestions=row.document.catalogue_kind==='unknown'?Object.entries(views).flatMap(([asset,r])=>{const c=garmentMapping(r,row.document,asset).proposal.category_suggestion;return c?[{category:c.category,assetId:asset}]:[];}):[];
 return NextResponse.json({suggestions,revision:row.revision},{headers:{'Cache-Control':'private, no-store'}});
}catch(e){return captureError(e);}}
export async function POST(request:Request,{params}:Context){try{
 const {actor,row,job,views}=await context(request,(await params).id),body=await captureBody(request);
 if(row.target_type==='product'&&!(await passportAccess(actor,row.target_id)).canEdit)throw new AuthError('Catalogue editing is not permitted.',403);
 if(!UUID.test(body.operationId||'')||(!job&&body.manual!==true))throw new AuthError('Saved suggestion and operation identity required.',400);
 const replay=row.document.evidence.some((e:{evidence_id:string})=>e.evidence_id===`category-review:${body.operationId}:${body.category}`);
 if(!replay&&body.revision!==row.revision)throw new AuthError('Profile changed; reload before confirming category.',409);
 const next=confirmCategory(row.document,body.category,views,job?.id||'manual-category',actor.userId,body.operationId,new Date().toISOString(),body.manual===true);
 const saved=replay?row:await saveProfile(actor,row,next);
 return NextResponse.json({profile:saved.document},{headers:{'Cache-Control':'private, no-store'}});
}catch(e){return captureError(e);}}
