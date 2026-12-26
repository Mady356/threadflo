import {NextResponse} from 'next/server';
import {UUID} from '@/lib/server/sales-workspace';
import {salesDatabase} from '@/lib/server/sales-database';
import {AuthError,authErrorResponse} from '@/lib/server/auth';
import {requireOperationalActor} from '@/lib/server/operational/authz';
import {canAccessFunction} from '@/lib/function-access';
import {boundedBody} from '@/lib/server/vision-storage';
import {costsFor} from '@/lib/buying-prices';
const json=(v:unknown)=>NextResponse.json(v,{headers:{'Cache-Control':'no-store'}});
async function scope(entity:string,product:string,write=false){
 const actor=await requireOperationalActor({write}),db=salesDatabase();
 if(!UUID.test(entity)||!UUID.test(product)||!canAccessFunction(actor.role,'view_product_passport'))throw new AuthError('Item location is not authorised.',403);
 const [branch,grant]=await Promise.all([db.from('company_entities').select('id').eq('id',entity).eq('business_group_id',actor.businessGroupId).maybeSingle(),db.from('entity_access').select('permissions').eq('user_id',actor.userId).eq('company_entity_id',entity)]);
 if(branch.error||grant.error)throw new AuthError('Could not verify Item Master access.',503);
 const grants=grant.data||[],admin=['owner','admin','manager'].includes(actor.role);
 if(!branch.data||(!admin&&!grants.some(g=>g.permissions?.view===true))||grants.some(g=>g.permissions?.view===false||g.permissions?.view_product_passport===false))throw new AuthError('Item location is not authorised.',403);
 const canEdit=canAccessFunction(actor.role,'item_master_edit')&&!grants.some(g=>g.permissions?.item_master_edit===false);
 if(write&&!canEdit)throw new AuthError('A catalogue editor must save this colour.',403);
 const item=await db.from('products').select('id,metadata').eq('id',product).eq('business_group_id',actor.businessGroupId).maybeSingle();
 if(item.error||!item.data)throw new AuthError('Item unavailable.',404);
 return {actor,db,item:item.data,canEdit};
}
export async function GET(request:Request){try{
 const q=new URL(request.url).searchParams,{actor,db,item,canEdit}=await scope(q.get('entity')||'',q.get('product')||'');
 const result=await db.from('item_design_colours').select('id,name,asset_id').eq('business_id',actor.businessId).eq('product_id',item.id).order('created_at').limit(100);
 if(result.error)throw new AuthError('Colour choices need the retail database update.',503);
 const legacy=String(item.metadata?.colour||'');
 let pieces:unknown[]=[],history:unknown[]=[];
 if(q.get('pieces')==='1'){const [units,events]=await Promise.all([db.from('inventory_units').select('id,barcode,metadata,location_id').eq('company_entity_id',q.get('entity')!).eq('product_id',item.id).eq('status','in_stock').eq('quantity',1).limit(100),db.from('retail_piece_events').select('id,barcode,from_colour,to_colour,created_at').eq('business_id',actor.businessId).eq('entity_id',q.get('entity')!).eq('product_id',item.id).order('created_at',{ascending:false}).limit(50)]);if(units.error||events.error)throw new AuthError('Could not read piece colour history.',503);pieces=(units.data||[]).filter(u=>String(u.metadata?.physicalIdentityVersion)==='1'&&!u.metadata?.reservation&&!u.metadata?.condition);history=events.data||[];}

 return json({colours:result.data,pieces:costsFor(actor.role,pieces),history,legacyColour:legacy,canEdit});
}catch(e){return e instanceof AuthError?authErrorResponse(e):NextResponse.json({error:'Could not load colours.'},{status:503});}}
export async function POST(request:Request){try{
 if(request.headers.get('origin')&&request.headers.get('origin')!==new URL(request.url).origin)throw new AuthError('Request not allowed.',403);
 const body=await(await boundedBody(request,4096)).json(),{actor,db}=await scope(String(body.entity||''),String(body.productId||''),true);
 if(!UUID.test(String(body.operationId||'')))throw new AuthError('A stable operation identity is required.',400);
 const {data,error}=await db.rpc('retail_colour_command',{p_business:actor.businessId,p_group:actor.businessGroupId,p_actor:actor.userId,p_entity:body.entity,p_operation:body.operationId,p_request:{action:body.action==='piece_colour'?'piece_colour':'catalogue_colour',productId:body.productId,name:String(body.name||'').trim(),assetId:body.assetId||null,...(body.action==='piece_colour'?{stockId:body.stockId,revision:body.revision}:{})}});
 if(error)throw new AuthError(/permission/.test(error.message)?'A catalogue editor must save this colour.':/revision/.test(error.message)?'This piece changed. Reload its current details.':'Could not save this colour. Your entry is retained.',409);
 return json(data);
}catch(e){return e instanceof AuthError?authErrorResponse(e):NextResponse.json({error:'Could not save colour.'},{status:503});}}
