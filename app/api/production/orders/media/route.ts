import {NextResponse} from 'next/server';
import {productionActor,productionAccess,productionLimitedRows,productionLocalDB} from '@/lib/server/production-workspace';
import {AuthError,authErrorResponse} from '@/lib/server/auth';
import {createSupabaseAdminClient} from '@/lib/supabase/admin';
import {UUID} from '@/lib/server/sales-workspace';
import type {ProductionOrder} from '@/lib/production/orders';
import { assertDraftVisible, visibleProductionJob } from "@/lib/server/store-record-visibility";
export const runtime='nodejs';
/** Authorise by the actual plan or immutable issued snapshot, never an asset ID alone. */
export async function GET(request:Request){
 try{
  const actor=await productionActor(request),q=new URL(request.url).searchParams,entity=q.get('entity')||'',order=q.get('order')||'',job=q.get('job')||'',id=q.get('id')||'';
  await productionAccess(actor,entity,'save');
  if(!UUID.test(id)||(!UUID.test(order)&&!UUID.test(job)))throw new AuthError('Invalid instruction reference',400);
  let plans:ProductionOrder[]=[];
  if(job){const [row]=await productionLimitedRows('production_jobs',{id:job,business_group_id:actor.businessGroupId,company_entity_id:entity},{limit:1});if(row)assertDraftVisible(visibleProductionJob(actor.userId,row));plans=(row?.workspace?.orderGroups||[]).map((g:any)=>g.snapshot);}
  else {const [row]=await productionLimitedRows('production_orders',{id:order,business_id:actor.businessId,company_entity_id:entity},{limit:1});if(row)plans=[row.document];}
  if(!plans.some(p=>p.items.some(i=>i.instructions.attachmentIds.includes(id))))throw new AuthError('Private instruction unavailable',404);
  const [asset]=await productionLimitedRows('media_assets',{id,business_group_id:actor.businessGroupId},{limit:1});
  if(!asset||asset.metadata?.entity!==entity||asset.metadata?.bucket!=='threadflo-production-private')throw new AuthError('Private instruction unavailable',404);
  let bytes:Uint8Array;
  if(productionLocalDB())bytes=new Uint8Array(Buffer.from(asset.metadata.localFixtureBytes||'','base64'));
  else {const {data,error}=await createSupabaseAdminClient().storage.from('threadflo-production-private').download(asset.storage_url);if(error||!data)throw new AuthError('Private reference unavailable',503);bytes=new Uint8Array(await data.arrayBuffer());}
  return new NextResponse(new Uint8Array(bytes),{headers:{'Content-Type':asset.mime_type,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; sandbox"}});
 }catch(e){return authErrorResponse(e);}
}
