import { captureDB, captureCheck } from "./smart-capture";
import { passportAccess } from "./shared-passport";
import type { OperationalActor } from "./operational/authz";
import type { ProductMedia } from "@/lib/passport/media";
import { legacyMediaReferences } from "@/lib/passport/media";
import { AuthError } from "./auth";
/** Legacy references remain references; they do not acquire model observations. */
export async function legacyProductMedia(
  actor: OperationalActor,
  productId: string,
): Promise<ProductMedia[]> {
  await passportAccess(actor, productId);
  return (await legacyMediaForAuthorizedProducts(actor,[productId])).get(productId)||[];
}
/** IDs must come from a branch-authorized product query. Delivery independently
 * reauthorizes the product and exact linked asset on every request. */
export async function legacyMediaForAuthorizedProducts(actor:OperationalActor,productIds:string[]){
 if(!productIds.length)return new Map<string,ProductMedia[]>();
 if(productIds.length>100)throw new AuthError('Choose up to 100 products.',400);
  const rows = captureCheck(
    await captureDB()
      .from("product_media")
      .select("id,product_id,purpose,media_type,component_id")
      .in("product_id", productIds)
      .eq("media_type", "image")
      .in("purpose", ["product_photo", "catalog", "inward_photo"])
      .is("component_id", null)
      .order("uploaded_at")
      .limit(1000),
  );
 const links=captureCheck(await captureDB().from('media_links').select('media_id,linked_entity_id').eq('linked_entity_type','product').in('linked_entity_id',productIds).order('created_at').limit(1000));
 const media=links.length?captureCheck(await captureDB().from('media_assets').select('id').eq('business_group_id',actor.businessGroupId).eq('media_type','image').in('purpose',['product_photo','catalog','inward_photo']).in('id',Array.from(new Set(links.map(l=>l.media_id))))):[];
 const allowed=new Set(media.map(m=>m.id));
 return new Map(productIds.map(id=>[id,legacyMediaReferences(id,[...rows.filter(r=>r.product_id===id),...links.filter(l=>l.linked_entity_id===id&&allowed.has(l.media_id)).map(l=>({id:`asset:${l.media_id}`}))])]));
}
export async function legacyPhotoURL(
  actor: OperationalActor,
  productId: string,
  mediaId: string,
) {
  await passportAccess(actor, productId);
  let row;
  if(mediaId.startsWith('asset:')){
   const assetId=mediaId.slice(6);
   if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(assetId))throw new AuthError('Product image unavailable.',404);
   const links=captureCheck(await captureDB().from('media_links').select('media_id').eq('linked_entity_type','product').eq('linked_entity_id',productId).eq('media_id',assetId).limit(1));
   if(!links.length)throw new AuthError('Product image unavailable.',404);
   const asset=captureCheck(await captureDB().from('media_assets').select('id,storage_url,purpose,media_type').eq('id',assetId).eq('business_group_id',actor.businessGroupId).maybeSingle());
   row=asset?{...asset,media_url:asset.storage_url,component_id:null}:null;
  }else row = captureCheck(
    await captureDB()
      .from("product_media")
      .select("id,media_url,purpose,media_type,component_id")
      .eq("product_id", productId)
      .eq("id", mediaId)
      .maybeSingle(),
  );
  if (
    !row ||
    row.media_type !== "image" ||
    row.component_id ||
    !["product_photo", "catalog", "inward_photo"].includes(row.purpose)
  )
    throw new AuthError("Product image unavailable.", 404);
  const url = String(row.media_url || "");
  if (url.startsWith("/") && !url.startsWith("//")) return url;
  const parsed = new URL(url);
  if (parsed.protocol !== "https:")
    throw new AuthError("Legacy media address is not supported.", 409);
  // Never fetch arbitrary remote media server-side; retain the authorised legacy reference.
  return parsed.href;
}
