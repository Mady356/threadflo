import { AuthError } from './auth';
import { requireOperationalActor } from './operational/authz';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { isSupabaseConfigured } from '@/lib/supabase/config';
import { draftKeyBelongsTo, validDraftKey } from '@/lib/threadflo/draft-sync';
import { requireBusiness } from './visual-request';

export async function draftAccess(key: unknown, requestedBusiness?: string) {
 if(!validDraftKey(key))throw new AuthError('Invalid draft key.',400);
 // A hosted deployment must never silently fall back to ephemeral server files.
 if(isSupabaseConfigured() || process.env.VERCEL || process.env.NODE_ENV==='production') {
  const actor=await requireOperationalActor({write:true});
  const allowed=[actor.businessId,actor.businessGroupId];
  if((requestedBusiness&&!allowed.includes(requestedBusiness))||!draftKeyBelongsTo(key,actor.userId,allowed))throw new AuthError('This draft belongs to another account or business.',403);
  return {key,businessId:actor.businessId,userId:actor.userId,db:createSupabaseAdminClient(),stamp:false,actor};
 }
 const access=await requireBusiness(requestedBusiness);
 if(!access.businessId)throw new AuthError('Sign in again to sync this draft.',access.error||401);
 if(!key.startsWith(`threadflo:draft:v1:${access.businessId}:`))throw new AuthError('Draft business does not match.',403);
 return {key,businessId:access.businessId,userId:null,db:null,stamp:access.stamp,actor:null};
}
export function draftStorageError(error:{code?:string;message?:string}) {
 if(['42P01','42883','PGRST202','PGRST205'].includes(error.code||''))return new AuthError('Cloud draft storage is not ready. Ask an administrator to apply migration 028. You can leave with the draft saved on this device.',503);
 return new AuthError('The draft service could not save or load your work. Retry, or keep the draft on this device.',503);
}
