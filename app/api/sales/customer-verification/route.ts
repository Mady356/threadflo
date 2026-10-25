import {NextResponse} from 'next/server';
import {salesActor,allowedEntities,UUID} from '@/lib/server/sales-workspace';
import {salesDatabase} from '@/lib/server/sales-database';
import {customerVerification,configuredCustomerProvider} from '@/lib/server/customer-verification';
import {AuthError,authErrorResponse} from '@/lib/server/auth';
import {boundedBody} from '@/lib/server/vision-storage';
export async function POST(request:Request){try{
 if(request.headers.get('origin')&&request.headers.get('origin')!==new URL(request.url).origin)throw new AuthError('Request not allowed.',403);
 const actor=await salesActor(true),body=await(await boundedBody(request,2048)).json(),entity=String(body.entity||''),db=salesDatabase();
 if(!(await allowedEntities(actor)).includes(entity))throw new AuthError('Selling location is not authorised.',403);
 const verification=customerVerification({command:async args=>{const r=await db.rpc('retail_customer_challenge',args);if(r.error)throw new AuthError('Verification is unavailable. Your visit is retained.',503);return r.data;}},configuredCustomerProvider(),process.env.THREADFLO_CUSTOMER_VERIFICATION_SECRET||'');
 let result:unknown;
 if(body.action==='issue')result=await verification.issue(actor,entity,body.phone);
 else if(body.action==='verify'&&UUID.test(String(body.id||'')))result=await verification.verify(actor,entity,body.id,String(body.code||''));
 else if(body.action==='register'&&UUID.test(String(body.id||''))){
  const r=await db.rpc('retail_verified_customer',{p_business:actor.businessId,p_group:actor.businessGroupId,p_actor:actor.userId,p_entity:entity,p_id:body.id,p_name:String(body.name||'').trim()});
  if(r.error)throw new AuthError('The verified context is unavailable. Request a new code or use staff lookup.',409);result=r.data;
 }else throw new AuthError('Invalid verification request.',400);
 return NextResponse.json(result,{headers:{'Cache-Control':'no-store'}});
}catch(e){return e instanceof AuthError?authErrorResponse(e):NextResponse.json({error:'Customer verification unavailable.'},{status:503});}}
