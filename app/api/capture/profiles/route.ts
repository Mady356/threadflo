import {NextResponse} from 'next/server';
import {captureActor,captureDB,captureCheck,createClothingProfile} from '@/lib/server/smart-capture';
import {allowedEntities,UUID} from '@/lib/server/sales-workspace';
import {canAccessFunction} from '@/lib/function-access';
import {AuthError} from '@/lib/server/auth';
import {captureBody,captureError} from '@/lib/server/capture-http';
import {validateProfile} from '@/lib/smart-capture/validation';
import {catalogueSelections} from '@/lib/smart-capture/profile';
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
 const rows=Array.from(new Set(profiles.map(p=>p.target_id))).map(productId=>{const scoped=profiles.filter(p=>p.target_id===productId&&['design','variant'].includes(p.document.subject.scope));const p=scoped.length===1?scoped[0]:null;return {productId,profileId:p?.id||'',selected:p?catalogueSelections(validateProfile(p.document)):[]};});
 return NextResponse.json({rows,next:!requested&&products.length===100&&offset<100000?offset+100:null},{headers:{'Cache-Control':'no-store'}});
 }catch(e){return captureError(e);}}
