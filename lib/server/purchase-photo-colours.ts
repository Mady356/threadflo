import {createSupabaseAdminClient} from '@/lib/supabase/admin';
import type {OperationalActor} from './operational/authz';
import {purchaseColourFromPixels,type PurchaseColourPixels} from '@/lib/threadflo/purchase-colour-read';

/** Existing worker publication fences the measurement; failure leaves colour unresolved. */
export async function purchasePhotoColours(actor:OperationalActor,entity:string,photos:Array<{profile:string;asset:string}>) {
 if(!photos.length)return {} as Record<string,string>;
 const {data,error}=await createSupabaseAdminClient().rpc('purchase_photo_colour_reads',{
  p_business:actor.businessId,p_actor:actor.userId,p_entity:entity,p_photos:photos,
 });
 if(error)return {} as Record<string,string>;
 return Object.fromEntries(Object.entries((data||{}) as Record<string,PurchaseColourPixels>).map(([asset,read])=>[asset,purchaseColourFromPixels(read)]));
}
