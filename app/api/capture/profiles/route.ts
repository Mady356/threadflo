import {NextResponse} from 'next/server';
import {captureActor,captureScope,captureDB,captureCheck,createClothingProfile} from '@/lib/server/smart-capture';
import {captureBody,captureError} from '@/lib/server/capture-http';
import {validateProfile} from '@/lib/smart-capture/validation';
import {catalogueSelections} from '@/lib/smart-capture/profile';
export const runtime='nodejs';
export async function POST(request:Request){try{const a=await captureActor(request),body=await captureBody(request);const row=await createClothingProfile(a,body,body.category);return NextResponse.json({id:row.id,profile:row.document});}catch(e){return captureError(e);}}
/** Only accepted values for authorized, exact current-branch products. No drafts
 * or unreviewed model proposals enter the default catalogue search projection. */
export async function GET(request:Request){try{
 const a=await captureActor(request),url=new URL(request.url),entity=url.searchParams.get('entity')||'';await captureScope(a,entity,'product');
 const offset=Math.floor(Math.max(0,Math.min(100000,Number(url.searchParams.get('offset'))||0)));
 const products=captureCheck(await captureDB().from('products').select('id').eq('business_group_id',a.businessGroupId).eq('current_entity_id',entity).order('id').range(offset,offset+99));
 const profiles=products.length?captureCheck(await captureDB().from('clothing_profiles').select('id,target_id,document').eq('business_id',a.businessId).eq('entity_id',entity).eq('target_type','product').in('target_id',products.map(p=>p.id))):[];
 return NextResponse.json({rows:profiles.map(p=>({productId:p.target_id,profileId:p.id,selected:catalogueSelections(validateProfile(p.document))})),next:products.length===100&&offset<100000?offset+100:null},{headers:{'Cache-Control':'no-store'}});
 }catch(e){return captureError(e);}}
