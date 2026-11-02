import {NextResponse} from 'next/server';
import {AuthError,authErrorResponse} from '@/lib/server/auth';
import {requireOperationalActor} from '@/lib/server/operational/authz';
import {assertCaptureAccess} from '@/lib/server/capture-access';
import {createSupabaseAdminClient} from '@/lib/supabase/admin';
import {boundedBody} from '@/lib/server/vision-storage';
import {UUID} from '@/lib/server/sales-workspace';
export async function POST(request:Request){try{
 if(request.headers.get('origin')&&request.headers.get('origin')!==new URL(request.url).origin)throw new AuthError('Request not allowed',403);
 const actor=await requireOperationalActor({write:true});if(!['owner','admin','manager'].includes(actor.role))throw new AuthError('Ask a manager to add a place.',403);
 const body=await(await boundedBody(request,4096)).json(),name=typeof body.name==='string'?body.name.trim():'';
 if(!UUID.test(body.id||'')||!UUID.test(body.entity||'')||!name||name.length>120)throw new AuthError('Enter a place name.',400);
 const db=createSupabaseAdminClient();await assertCaptureAccess(db,actor,body.entity,'invoice');
 const write=await db.from('inventory_locations').upsert({id:body.id,company_entity_id:body.entity,name,location_type:'store'},{onConflict:'id',ignoreDuplicates:true});if(write.error)throw new AuthError('Place save not confirmed. Retry the same request.',503);
 const result=await db.from('inventory_locations').select('id,name,company_entity_id').eq('id',body.id).eq('company_entity_id',body.entity).maybeSingle();if(result.error||!result.data)throw new AuthError('Place unavailable.',404);
 if(result.data.name!==name)throw new AuthError('Place identity was reused with different details.',409);
 return NextResponse.json(result.data,{headers:{'Cache-Control':'private, no-store'}});
}catch(error){return authErrorResponse(error);}}
