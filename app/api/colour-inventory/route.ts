import {purchasePhotoColours} from '@/lib/server/purchase-photo-colours';
import {NextResponse} from 'next/server';
import {captureActor,captureAsset} from '@/lib/server/smart-capture';
import {captureBody,captureError} from '@/lib/server/capture-http';
import {catalogueBranch,catalogueContext} from '@/lib/server/item-master-catalogue';
import {createSupabaseAdminClient} from '@/lib/supabase/admin';
import {AuthError} from '@/lib/server/auth';
import {detectedPurchaseColour} from '@/lib/threadflo/purchase-colour-read';
import {photoColour} from '@/lib/threadflo/photo-colour';
import {photoDetails} from '@/lib/threadflo/photo-details';
import {shopColours} from '@/lib/server/shop-colours';
import type {ClothingProfile} from '@/lib/smart-capture/validation';

const headers={'Cache-Control':'private, no-store'},uuid=/^[0-9a-f-]{36}$/i;
export async function GET(request:Request){
 try{
  const actor=await captureActor(request),db=createSupabaseAdminClient(),url=new URL(request.url),entity=url.searchParams.get('entity')||'';
  const branch=await catalogueBranch(actor,entity);
  const photo=url.searchParams.get('photo');
  if(photo){const asset=await captureAsset(actor,photo);
   if(asset.entity_id!==entity)throw new AuthError('Photo is in another branch.',403);
   const {data,error}=await db.from('clothing_profiles').select('id,document').eq('business_id',actor.businessId).eq('user_id',actor.userId).eq('entity_id',entity).eq('target_id',asset.target_id).eq('line_id',asset.line_id).maybeSingle();
   if(error)throw new AuthError('Photo analysis unavailable.',503);
   const colours=data?await purchasePhotoColours(actor,entity,[{profile:data.id,asset:photo}]):{};
   const read=data?.document as ClothingProfile|undefined;if(!read)return NextResponse.json({colour:'',suggestion:null,details:null,words:null},{headers});
   // The shop's own colour words are looked up only once there is something to show in them.
   const words=photoColour(read,photo)||photoDetails(read,photo).otherColours.length?await shopColours(actor.businessGroupId):null;
   return NextResponse.json({colour:detectedPurchaseColour(read,photo)||colours[photo]||'',suggestion:photoColour(read,photo,words),details:photoDetails(read,photo,words),words},{headers});
  }
  if(url.searchParams.get('view')==='parties'){
   const {data,error}=await db.from('external_parties').select('id,name,party_type').eq('business_group_id',actor.businessGroupId).in('party_type',['supplier','manufacturer','designer']).order('name').limit(500);
   if(error)throw new AuthError('Supplier and designer lookup unavailable.',503);
   return NextResponse.json({parties:data},{headers});
  }
  const product=url.searchParams.get('product');
  if(product){
   if(!uuid.test(product))throw new AuthError('Invalid inventory item.',400);
   const grouped=await db.rpc('colour_inventory_group',{p_business:actor.businessId,p_group:actor.businessGroupId,p_entity:entity,p_product:product});
   if(grouped.error)throw new AuthError('Item details unavailable.',503);
   if(!grouped.data)throw new AuthError('Item unavailable in this branch.',404);
   const canonicalProductId=String(grouped.data.canonicalProductId);
   const {data:p,error}=await db.from('products').select('title,category,metadata,image_url,current_entity_id').eq('id',canonicalProductId).eq('business_group_id',actor.businessGroupId).single();
   if(error||!p)throw new AuthError('Item unavailable in this branch.',404);
   let context;
   if(p.current_entity_id===entity)context=await catalogueContext(actor,canonicalProductId);
   else {const read=await db.rpc('item_master_context',{p_business:actor.businessId,p_group:actor.businessGroupId,p_entity:p.current_entity_id,p_product:canonicalProductId});if(read.error)throw new AuthError('Item details unavailable.',503);context=read.data;context.price.editable=false;}
   const canSeeCost=['owner','admin','manager','purchase','accounts'].includes(actor.role);
   let purchases:Array<{rate:number}>=[];
   if(canSeeCost){const history=await db.rpc('colour_inventory_purchases',{p_group:actor.businessGroupId,p_entity:entity,p_product:canonicalProductId});
    if(history.error)throw new AuthError('Purchase history unavailable.',503);purchases=history.data||[];}
   let canResolveColour=false;
   if(['owner','admin'].includes(actor.role)&&p.metadata?.identity_version===2&&p.metadata?.colour_pending===true){
    const preview=await db.rpc('preview_item_colour_resolution',{p_business:actor.businessId,p_group:actor.businessGroupId,p_actor:actor.userId,p_entity:entity,p_product:product,p_colour:''});
    if(preview.error&&!/colour_(permission_denied|scope|already_resolved)/.test(preview.error.message))throw new AuthError('Colour status unavailable.',503);
    canResolveColour=!preview.error;
   }
   return NextResponse.json({context,title:p.title,category:p.category,photo:p.image_url,colour:p.metadata?.colour,
    cost:canSeeCost?(purchases[0]?.rate??p.metadata?.last_purchase_rate??null):null,canSeeCost,purchases,canResolveColour,...grouped.data},{headers});
  }
  const offset=Number(url.searchParams.get('offset')||0),purchase=url.searchParams.get('purchase');
  if(!Number.isInteger(offset)||offset<0||offset>100000||purchase&&!uuid.test(purchase))throw new AuthError('Invalid inventory filter.',400);
  const {data,error}=await db.rpc('colour_inventory_directory',{p_business:actor.businessId,p_group:actor.businessGroupId,p_entity:entity,p_query:(url.searchParams.get('q')||'').trim().slice(0,160),p_purchase:purchase||null,p_offset:offset});
  if(error)throw new AuthError('Inventory unavailable. Please retry.',503);
  let canCreate=false;try{await catalogueBranch(actor,entity,true);canCreate=true;}catch{/* Directory remains read-only. */}
  return NextResponse.json({...data,branch:branch.name,canCreate},{headers});
 }catch(e){return captureError(e);}
}
export async function POST(request:Request){
 try{
  const actor=await captureActor(request),body=await captureBody(request),db=createSupabaseAdminClient(),entity=String(body.entity||'');
  await catalogueBranch(actor,entity,true);
  if(!uuid.test(String(body.operationId))||!uuid.test(String(body.asset))||!['supplier','designer'].includes(body.kind))throw new AuthError('Invalid new item.',400);
  for(const key of ['who','category','unit'])if(typeof body[key]!=='string'||!body[key].trim()||body[key].length>160)throw new AuthError('Enter supplier/designer, product and unit.',400);
  if(body.kind==='supplier'&&(typeof body.design!=='string'||!body.design.trim()||body.design.length>160))throw new AuthError('Enter their item code.',400);
  if(body.whoId&&!uuid.test(String(body.whoId)))throw new AuthError('Choose a valid supplier or designer.',400);
  for(const key of ['cost','price'])if(body[key]!=null&&(typeof body[key]!=='number'||!Number.isFinite(body[key])||body[key]<0||body[key]>100000000))throw new AuthError('Enter valid prices.',400);
  if(body.price!=null&&!['owner','admin','manager'].includes(actor.role)||body.cost!=null&&!['owner','admin','manager','purchase','accounts'].includes(actor.role))throw new AuthError('Price changes require an authorised manager.',403);
  const input={kind:body.kind,who:body.who.trim(),whoId:body.whoId||null,category:body.category.trim(),design:body.kind==='supplier'?body.design.trim():'',unit:body.unit.trim(),cost:body.cost??null,price:body.price??null,asset:body.asset,entity};
  const prior=await db.from('catalogue_operations').select('actor_id,request,result').eq('business_id',actor.businessId).eq('operation_id',body.operationId).maybeSingle();
  if(prior.error)throw new AuthError('Could not check item creation status.',503);
  if(prior.data){const {colour:_,...saved}=prior.data.request;if(prior.data.actor_id!==actor.userId||Object.keys(input).some(k=>saved[k]!==input[k as keyof typeof input]))throw new AuthError('Creation request changed. Reload before retrying.',409);return NextResponse.json(prior.data.result,{headers});}
  const asset=await captureAsset(actor,body.asset);
  if(asset.entity_id!==entity||asset.user_id!==actor.userId||asset.source_line_identity?.standaloneItem!==true)throw new AuthError('Use the photo taken for this new item.',403);
  const profile=await db.from('clothing_profiles').select('id,document').eq('business_id',actor.businessId).eq('user_id',actor.userId).eq('target_id',asset.target_id).eq('line_id',asset.line_id).maybeSingle();
  if(profile.error||!profile.data)throw new AuthError('Finish saving the item photo first.',409);
  const colours=await purchasePhotoColours(actor,entity,[{profile:profile.data.id,asset:body.asset}]);
  const colour=detectedPurchaseColour(profile.data.document as ClothingProfile,body.asset)||colours[body.asset]||'';
  const {data,error}=await db.rpc('create_colour_inventory_item',{p_business:actor.businessId,p_group:actor.businessGroupId,p_actor:actor.userId,p_entity:entity,p_operation:body.operationId,p_request:{...input,colour}});
  if(error)throw new AuthError('Could not create the item. Your photo is retained; retry uses the same request.',409);
  return NextResponse.json(data,{headers});
 }catch(e){return captureError(e);}
}
