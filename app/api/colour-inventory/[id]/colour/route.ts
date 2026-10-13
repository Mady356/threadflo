import {NextResponse} from 'next/server';
import {captureActor} from '@/lib/server/smart-capture';
import {captureBody,captureError} from '@/lib/server/capture-http';
import {catalogueBranch} from '@/lib/server/item-master-catalogue';
import {createSupabaseAdminClient} from '@/lib/supabase/admin';
import {AuthError} from '@/lib/server/auth';

const headers={'Cache-Control':'private, no-store'};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Context={params:Promise<{id:string}>};
function failure(message:string):never {
 if(/owner_required|permission_denied|colour_scope/.test(message))throw new AuthError('Only an authorised owner or admin can resolve this colour.',403);
 if(/not_found/.test(message))throw new AuthError('Item unavailable.',404);
 if(/legacy_unchanged/.test(message))throw new AuthError('Existing inventory codes are kept unchanged.',409);
 if(/already_resolved/.test(message))throw new AuthError('This colour has already been resolved. Reload the item.',409);
 if(/preview_changed|request_changed/.test(message))throw new AuthError('The item or matching identity changed. Review the updated code before saving.',409);
 if(/target_archived/.test(message))throw new AuthError('This colour belongs to an archived item. Restore that item before linking it.',409);
 if(/unit_mismatch/.test(message))throw new AuthError('The matching item uses a different stock unit. Correct its unit before linking these items.',409);
 if(/not_configured/.test(message))throw new AuthError('Choose a colour from Naming logic.',400);
 throw new AuthError('Colour resolution is unavailable. Your item is unchanged; retry the same save.',503);
}
async function scope(request:Request,context:Context,entity:string){
 const actor=await captureActor(request),{id}=await context.params;
 if(!['owner','admin'].includes(actor.role))throw new AuthError('Only an owner or admin can resolve colours.',403);
 if(!uuid.test(id)||!uuid.test(entity))throw new AuthError('Invalid inventory item or branch.',400);
 await catalogueBranch(actor,entity);
 return {actor,id,db:createSupabaseAdminClient()};
}
export async function GET(request:Request,context:Context){
 try{
  const url=new URL(request.url),entity=url.searchParams.get('entity')||'',colour=url.searchParams.get('colour')||'';
  if(colour.length>160)throw new AuthError('Invalid colour.',400);
  const {actor,id,db}=await scope(request,context,entity);
  const {data,error}=await db.rpc('preview_item_colour_resolution',{p_business:actor.businessId,p_group:actor.businessGroupId,p_actor:actor.userId,p_entity:entity,p_product:id,p_colour:colour});
  if(error)failure(error.message);
  return NextResponse.json(data,{headers});
 }catch(e){return captureError(e);}
}
export async function POST(request:Request,context:Context){
 try{
  const body=await captureBody(request),entity=String(body.entity||'');
  const {actor,id,db}=await scope(request,context,entity);
  if(!uuid.test(String(body.operationId))||!uuid.test(String(body.expectedTarget))||!Number.isInteger(body.revision)||Number(body.revision)<0||typeof body.colour!=='string'||!body.colour.trim()||body.colour.length>160||typeof body.expectedCode!=='string'||body.expectedCode.length>1000)throw new AuthError('Review the colour and updated code before saving.',400);
  const {data,error}=await db.rpc('resolve_item_colour',{p_business:actor.businessId,p_group:actor.businessGroupId,p_actor:actor.userId,p_entity:entity,p_operation:body.operationId,
   p_request:{action:'resolve_colour',productId:id,colour:body.colour,expectedTarget:body.expectedTarget,expectedCode:body.expectedCode,revision:body.revision}});
  if(error)failure(error.message);
  return NextResponse.json(data,{headers});
 }catch(e){return captureError(e);}
}
