import {createHmac,randomInt,randomUUID} from 'node:crypto';
import {AuthError} from './auth';
import type {OperationalActor} from './operational/authz';
import {customerMobile} from '@/lib/threadflo/customer-details';

export type CustomerCodeProvider={send:(phone:string,code:string)=>Promise<void>};
export type VerificationStore={command:(args:Record<string,unknown>)=>Promise<Record<string,any>>};
/** Provider is supplied by server configuration only; no request can select a mock/bypass. */
export function customerVerification(store:VerificationStore,provider:CustomerCodeProvider|null,secret:string){
 const available=Boolean(provider&&secret.length>=32);
 const digest=(value:string)=>createHmac('sha256',secret).update(value).digest('hex');
 return {
  available,
  async issue(actor:OperationalActor,entity:string,input:unknown){
   if(!available)throw new AuthError('Customer verification is not configured. Continue as a walk-in or use authorised staff lookup.',503);
   const phone=customerMobile(input);if(!phone)throw new AuthError('Enter a valid mobile number.',400);
   const id=randomUUID(),code=String(randomInt(100000,1000000));
   const scope={p_business:actor.businessId,p_group:actor.businessGroupId,p_actor:actor.userId,p_entity:entity,p_id:id};
   const result=await store.command({...scope,p_action:'issue',p_phone:phone,p_phone_hash:digest(`${actor.businessId}:${phone}`),p_code_hash:digest(`${id}:${code}`)});
   if(result.status!=='issued')throw new AuthError('Please wait before requesting another code.',429);
   try{await provider!.send(phone,code);}catch{await store.command({...scope,p_action:'delivery_failed',p_phone:'',p_phone_hash:'',p_code_hash:''});throw new AuthError('The code could not be delivered. Please retry later or continue as a walk-in.',503);}
   return {id,expiresIn:600,retryAfter:60};
  },
  async verify(actor:OperationalActor,entity:string,id:string,code:string){
   if(!available)throw new AuthError('Customer verification is not configured.',503);
   if(!/^[0-9]{6}$/.test(code))throw new AuthError('Enter the six-digit code.',400);
   const result=await store.command({p_business:actor.businessId,p_group:actor.businessGroupId,p_actor:actor.userId,p_entity:entity,p_id:id,p_action:'verify',p_phone:'',p_phone_hash:'',p_code_hash:digest(`${id}:${code}`)});
   if(result.status==='ambiguous')throw new AuthError('This shared mobile number needs authorised staff review.',409);
   if(!['verified','new'].includes(result.status))throw new AuthError('The code is invalid or expired. Request a new code.',400);
   return result;
  }
 };
}
// No delivery provider is currently approved/configured. Installing an adapter
// requires an environment-specific integration; the application never fakes OTP success.
export function configuredCustomerProvider():CustomerCodeProvider|null{return null;}
