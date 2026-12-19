import {listPage} from '@/lib/list-page';
import {instrumentRoute} from '@/lib/server/performance';
import { NextResponse } from 'next/server';
import { AuthError,authErrorResponse } from '@/lib/server/auth';
import { assertOperationRole,requireOperationalActor } from '@/lib/server/operational/authz';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { boundedBody } from '@/lib/server/vision-storage';
import { assertCaptureAccess } from '@/lib/server/capture-access';
import { UUID } from '@/lib/server/sales-workspace';
const kinds=['supplier','agent','transporter'];
async function handleGET(request:Request){
 try{const actor=await requireOperationalActor();const params=new URL(request.url).searchParams,kind=params.get('kind')||'';
  if(kind==='item-colours'){
   assertOperationRole(actor.role,'purchase_inward');const entity=params.get('entity')||'',product=params.get('product')||'';if(!UUID.test(entity)||!UUID.test(product))throw new AuthError('Choose an original item and branch.',400);
   const db=createSupabaseAdminClient();await assertCaptureAccess(db,actor,entity,'invoice');
   const result=await db.rpc('purchase_item_colours',{p_business:actor.businessId,p_group:actor.businessGroupId,p_actor:actor.userId,p_entity:entity,p_product:product});if(result.error)throw new AuthError('Saved colour choices unavailable. You can still enter a colour explicitly.',503);
   const choices=Array.isArray(result.data)?result.data:[];return NextResponse.json({colours:choices.slice(0,100),hasMore:choices.length>100},{headers:{'Cache-Control':'private, no-store'}});
  }
  if(!kinds.includes(kind))throw new AuthError('Invalid master kind',400);
  const pagingParams=new URLSearchParams(params);
  // Preserve word boundaries when supplier punctuation is removed by the
  // shared safe-search parser (for example O'Neil or A & B Textiles).
  if(kind==='supplier'&&pagingParams.has('q'))pagingParams.set('q',String(pagingParams.get('q')).replace(/[^\p{L}\p{M}\p{N}\s@+.-]/gu,' '));
  let page:ReturnType<typeof listPage>;try{page=listPage(pagingParams);}catch{throw new AuthError('Invalid page',400);}
  let query=createSupabaseAdminClient().from('external_parties').select('id,name,gstin,phone,location').eq('business_group_id',actor.businessGroupId).order('name').order('id');
  query=kind==='supplier'?query.in('party_type',['supplier','manufacturer']):query.contains('metadata',{invoice_master_kind:kind});
  if(page.search){
   const search=page.search.replace(/\s+/g,'%');
   const terms=[`name.ilike.%${search}%`,`gstin.ilike.%${search}%`];
   if(kind==='supplier')terms.push(`supplier_code.ilike.%${search}%`);
   query=query.or(terms.join(','));
  }
  const {data,error}=await query.range(page.offset,page.offset+page.size);if(error)throw new AuthError('Could not load master records',503);return NextResponse.json({records:(data||[]).slice(0,page.size),hasMore:(data||[]).length>page.size},{headers:{'Cache-Control':'no-store'}});
 }catch(e){return e instanceof AuthError?authErrorResponse(e):NextResponse.json({error:'Lookup unavailable'},{status:503});}
}
export async function POST(request:Request){
 try{if(request.headers.get('origin')&&request.headers.get('origin')!==new URL(request.url).origin)throw new AuthError('Request not allowed',403);
  const actor=await requireOperationalActor({write:true});assertOperationRole(actor.role,'purchase_inward');
  const body=await(await boundedBody(request,8192)).json();
  if(!kinds.includes(body.kind)||typeof body.name!=='string'||!body.name.trim()||body.name.length>160||typeof body.id!=='string'||! /^[0-9a-f-]{36}$/i.test(body.id))throw new AuthError('Enter a valid name',400);
  const details={phone:String(body.phone||'').trim(),gstin:String(body.gstin||'').trim().toUpperCase(),location:String(body.address||'').trim()};
  if(details.phone.length>40||details.location.length>1000||details.gstin&&!/^\d{2}[A-Z0-9]{13}$/.test(details.gstin))throw new AuthError('Verify the supplier phone, address and GSTIN.',400);
  const db=createSupabaseAdminClient();const row={id:body.id,business_group_id:actor.businessGroupId,name:body.name.trim(),party_type:body.kind==='supplier'?'supplier':'other',...details,metadata:{invoice_master_kind:body.kind},notes:'Created explicitly from purchase invoice review'};
  if(body.kind==='supplier'){
   if(!UUID.test(body.id))throw new AuthError('Enter a valid supplier request identity.',400);
   if(body.unregistered !== undefined && (typeof body.unregistered !== 'boolean' || (body.unregistered && details.gstin)))throw new AuthError('Verify the supplier registration and GSTIN.',400);
   const {data,error}=await db.rpc('purchase_create_supplier',{p_business:actor.businessId,p_group:actor.businessGroupId,p_actor:actor.userId,p_id:body.id,p_name:row.name,p_phone:details.phone,p_address:details.location,p_gstin:details.gstin,p_unregistered:body.unregistered === true});
   if(error){
    if(error.message?.includes('supplier_duplicate'))throw new AuthError('A supplier with this name or GSTIN already exists. Search and select the saved supplier before continuing.',409,'supplier_duplicate');
    if(error.message?.includes('supplier_request_conflict'))throw new AuthError('This master identity belongs to a different saved request. Reload the saved supplier.',409);
    if(error.message?.includes('not_authorised'))throw new AuthError('Supplier creation is not permitted for this business or role.',403);
    if(error.message?.includes('invalid_supplier'))throw new AuthError('Verify the supplier name, phone, address and GSTIN.',400);
    throw new AuthError('Could not create supplier. Verify the reviewed Purchase supplier creation migration and retry the same request.',503);
   }
   if(!data||data.id!==body.id.toLowerCase())throw new AuthError('The original supplier request could not be verified. Retry the same request.',503);
   return NextResponse.json(data,{headers:{'Cache-Control':'no-store'}});
  }
  const prior=await db.from('external_parties').select('id,name,gstin,phone,location').eq('id',body.id).eq('business_group_id',actor.businessGroupId).maybeSingle();
  if(prior.error)throw new AuthError('Could not check the original master request. Retry before creating a supplier.',503);
  if(prior.data){
   if(prior.data.name!==row.name||String(prior.data.gstin||'')!==details.gstin||String(prior.data.phone||'')!==details.phone||String(prior.data.location||'')!==details.location)throw new AuthError('This master identity belongs to a different saved request. Reload the saved supplier.',409);
   return NextResponse.json(prior.data,{headers:{'Cache-Control':'no-store'}});
  }
  const {error}=await db.from('external_parties').upsert(row,{onConflict:'id',ignoreDuplicates:true});if(error)throw new AuthError('Could not create master record',503);
  const {data,error:readError}=await db.from('external_parties').select('id,name,gstin,phone,location').eq('id',body.id).eq('business_group_id',actor.businessGroupId).single();if(readError||!data)throw new AuthError('Record unavailable',404);
  if(data.name!==row.name||String(data.gstin||'')!==details.gstin||String(data.phone||'')!==details.phone||String(data.location||'')!==details.location)throw new AuthError('This master identity belongs to a different saved request. Reload the saved supplier.',409);
  return NextResponse.json(data,{headers:{'Cache-Control':'no-store'}});
 }catch(e){return e instanceof AuthError?authErrorResponse(e):NextResponse.json({error:'Could not save master'},{status:400});}
}

export const GET=instrumentRoute('master-picker',handleGET);
