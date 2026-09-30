import {instrumentRoute} from '@/lib/server/performance';
import { NextResponse } from 'next/server';
import { AuthError,authErrorResponse } from '@/lib/server/auth';
import { boundedBody } from '@/lib/server/vision-storage';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { allowedEntities,salesActor,salesCommand,visitDetails } from '@/lib/server/sales-workspace';
const json=(value:unknown)=>NextResponse.json(value,{headers:{'Cache-Control':'no-store'}});
async function handleGET(request:Request){try{const actor=await salesActor(),url=new URL(request.url),id=url.searchParams.get('id');if(id)return json(await visitDetails(actor,id));
 const entities=await allowedEntities(actor),entity=url.searchParams.get('entity');if(entity&&!entities.includes(entity))throw new AuthError('Location not authorised',403);
 const {data,error}=await createSupabaseAdminClient().from('sales_visits').select('*').eq('business_id',actor.businessId).in('company_entity_id',entity?[entity]:entities).neq('status','discarded').order('updated_at',{ascending:false}).limit(200);
 if(error)throw new AuthError('Sales visits unavailable. Apply migration 027.',503);return json({visits:data});
 }catch(e){return e instanceof AuthError?authErrorResponse(e):NextResponse.json({error:'Could not load sales'},{status:503});}}
async function handlePOST(request:Request){try{if(request.headers.get('origin')&&request.headers.get('origin')!==new URL(request.url).origin)throw new AuthError('Request not allowed',403);
 const actor=await salesActor(true);return json(await salesCommand(actor,await(await boundedBody(request,512*1024)).json()));
 }catch(e){return e instanceof AuthError?authErrorResponse(e):NextResponse.json({error:e instanceof Error?e.message:'Could not save sale'},{status:400});}}

export const GET=instrumentRoute('sales-read',handleGET);

export const POST=instrumentRoute('sales-write',handlePOST);
