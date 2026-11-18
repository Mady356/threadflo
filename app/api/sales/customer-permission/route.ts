import {NextResponse} from 'next/server';
import {salesActor,allowedEntities,UUID} from '@/lib/server/sales-workspace';
import {salesDatabase} from '@/lib/server/sales-database';
import {AuthError,authErrorResponse} from '@/lib/server/auth';
export async function GET(request:Request){try{
 const actor=await salesActor(),q=new URL(request.url).searchParams,entity=q.get('entity')||'',customer=q.get('customer')||'';
 if(!UUID.test(entity)||!UUID.test(customer)||!(await allowedEntities(actor)).includes(entity))throw new AuthError('Customer location is not authorised.',403);
 const db=salesDatabase(),owned=await db.from('customers').select('id').eq('id',customer).eq('business_group_id',actor.businessGroupId).maybeSingle();
 if(owned.error||!owned.data)throw new AuthError('Customer unavailable.',404);
 // Timestamp precision can tie; never let an older opt-in win over a withdrawal.
 const result=await db.from('retail_customer_permissions').select('id,allowed,scope,wording,recorded_at').eq('business_id',actor.businessId).eq('entity_id',entity).eq('customer_id',customer).order('recorded_at',{ascending:false}).order('allowed',{ascending:true}).order('id',{ascending:false}).limit(1);
 if(result.error)throw new AuthError('Could not verify contact permission.',503);
 return NextResponse.json({permission:result.data?.[0]||null},{headers:{'Cache-Control':'no-store'}});
}catch(e){return e instanceof AuthError?authErrorResponse(e):NextResponse.json({error:'Could not load contact permission.'},{status:503});}}
