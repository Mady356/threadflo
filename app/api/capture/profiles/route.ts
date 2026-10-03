import {NextResponse} from 'next/server';
import {captureActor,captureDB,captureCheck,createClothingProfile} from '@/lib/server/smart-capture';
import {allowedEntities,UUID} from '@/lib/server/sales-workspace';
import {canAccessFunction} from '@/lib/function-access';
import {AuthError} from '@/lib/server/auth';
import {captureBody,captureError} from '@/lib/server/capture-http';
import {validateProfile} from '@/lib/smart-capture/validation';
import {resolveProductKnowledge} from '@/lib/passport/resolved';
import {captureMedia} from '@/lib/passport/media';
import {legacyMediaForAuthorizedProducts} from '@/lib/server/product-media';
export const runtime='nodejs';
export async function POST(request:Request){try{const a=await captureActor(request),body=await captureBody(request);const row=await createClothingProfile(a,body,body.category);return NextResponse.json({id:row.id,profile:row.document});}catch(e){return captureError(e);}}
/** Only accepted values for authorized, exact current-branch products. No drafts
 * or unreviewed model proposals enter the default catalogue search projection. */
export async function GET(request:Request){try{
 const a=await captureActor(request),url=new URL(request.url),entity=url.searchParams.get('entity')||'';
 if(!UUID.test(entity)||!canAccessFunction(a.role,'view_product_passport')||!(await allowedEntities(a)).includes(entity))throw new AuthError('Catalogue not available.',403);
 const grants=captureCheck(await captureDB().from('entity_access').select('permissions').eq('user_id',a.userId).eq('company_entity_id',entity));if(grants.some(g=>g.permissions?.view===false))throw new AuthError('Branch permission revoked.',403);
 const offset=Math.floor(Math.max(0,Math.min(100000,Number(url.searchParams.get('offset'))||0)));
 const requested=url.searchParams.has('ids')?Array.from(new Set((url.searchParams.get('ids')||'').split(','))):null;
 if(requested&&(!requested.length||requested.length>100||requested.some(id=>!UUID.test(id))))throw new AuthError('Choose up to 100 valid product IDs.',400);
 let query=captureDB().from('products').select('id').eq('business_group_id',a.businessGroupId).eq('current_entity_id',entity).order('id');
 if(requested)query=query.in('id',requested);
 const products=captureCheck(await query.range(requested?0:offset,requested?99:offset+99));
 const profiles=products.length?captureCheck(await captureDB().from('clothing_profiles').select('id,target_id,document').eq('business_id',a.businessId).eq('entity_id',entity).eq('target_type','product').in('target_id',products.map(p=>p.id))):[];
 const legacyIds=products.filter(product=>!profiles.some(p=>p.target_id===product.id)).map(p=>p.id);
 let legacy:Awaited<ReturnType<typeof legacyMediaForAuthorizedProducts>>=new Map(),legacyError=false;
 try{legacy=await legacyMediaForAuthorizedProducts(a,legacyIds);}catch{legacyError=true;}
 const rows=products.map(({id:productId})=>{
  const scoped=profiles.filter(p=>p.target_id===productId&&['design','variant'].includes(p.document.subject.scope));
  const p=scoped.length===1?scoped[0]:null,document=p?validateProfile(p.document):null;
  const knowledge=resolveProductKnowledge(document),gallery=document?captureMedia(productId,document):legacy.get(productId)||[];
  return {productId,profileId:p?.id||'',selected:knowledge.fields.flatMap(f=>f.selected?[{attribute:f.attribute,target:f.target,value:f.selected.value,availability:f.selected.availability,basis:f.selected.basis,evidenceIds:f.selected.evidence_ids}]:[]),photoUrl:gallery.find(m=>m.main)?.thumbnail,mediaUnavailable:legacyError&&legacyIds.includes(productId)};
 });
 return NextResponse.json({rows,next:!requested&&products.length===100&&offset<100000?offset+100:null},{headers:{'Cache-Control':'no-store'}});
 }catch(e){return captureError(e);}}
