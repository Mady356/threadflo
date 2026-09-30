import {listPage} from '@/lib/list-page';
import {instrumentRoute} from '@/lib/server/performance';
import { NextResponse } from 'next/server';
import { AuthError,authErrorResponse } from '@/lib/server/auth';
import { assertOperationRole,requireOperationalActor } from '@/lib/server/operational/authz';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { boundedBody } from '@/lib/server/vision-storage';
const kinds=['supplier','agent','transporter'];
async function handleGET(request:Request){
 try{const actor=await requireOperationalActor();const kind=new URL(request.url).searchParams.get('kind')||'';if(!kinds.includes(kind))throw new AuthError('Invalid master kind',400);
  let page:ReturnType<typeof listPage>;try{page=listPage(new URL(request.url).searchParams);}catch{throw new AuthError('Invalid page',400);}
  let query=createSupabaseAdminClient().from('external_parties').select('id,name,gstin,phone,location').eq('business_group_id',actor.businessGroupId).order('name').order('id');
  query=kind==='supplier'?query.in('party_type',['supplier','manufacturer']):query.contains('metadata',{invoice_master_kind:kind});
  if(page.search)query=query.or(`name.ilike.%${page.search}%,gstin.ilike.%${page.search}%`);
  const {data,error}=await query.range(page.offset,page.offset+page.size);if(error)throw new AuthError('Could not load master records',503);return NextResponse.json({records:(data||[]).slice(0,page.size),hasMore:(data||[]).length>page.size},{headers:{'Cache-Control':'no-store'}});
 }catch(e){return e instanceof AuthError?authErrorResponse(e):NextResponse.json({error:'Lookup unavailable'},{status:503});}
}
export async function POST(request:Request){
 try{if(request.headers.get('origin')&&request.headers.get('origin')!==new URL(request.url).origin)throw new AuthError('Request not allowed',403);
  const actor=await requireOperationalActor({write:true});assertOperationRole(actor.role,'purchase_inward');
  const body=await(await boundedBody(request,8192)).json();
  if(!kinds.includes(body.kind)||typeof body.name!=='string'||!body.name.trim()||body.name.length>160||typeof body.id!=='string'||! /^[0-9a-f-]{36}$/i.test(body.id))throw new AuthError('Enter a valid name',400);
  const db=createSupabaseAdminClient();const row={id:body.id,business_group_id:actor.businessGroupId,name:body.name.trim(),party_type:body.kind==='supplier'?'supplier':'other',metadata:{invoice_master_kind:body.kind},notes:'Created explicitly from purchase invoice review'};
  const {error}=await db.from('external_parties').upsert(row,{onConflict:'id',ignoreDuplicates:true});if(error)throw new AuthError('Could not create master record',503);
  const {data,error:readError}=await db.from('external_parties').select('id,name,gstin,phone,location').eq('id',body.id).eq('business_group_id',actor.businessGroupId).single();if(readError||!data)throw new AuthError('Record unavailable',404);
  return NextResponse.json(data,{headers:{'Cache-Control':'no-store'}});
 }catch(e){return e instanceof AuthError?authErrorResponse(e):NextResponse.json({error:'Could not save master'},{status:400});}
}

export const GET=instrumentRoute('master-picker',handleGET);
