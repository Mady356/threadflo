import {resolveRetailPurchase} from './retail-purchase';
import {purchaseProduct,type ItemNamingRule} from '@/lib/threadflo/item-naming';
import {purchasePhotoColours} from './purchase-photo-colours';
import { AuthError } from './auth';
import { assertOperationRole, type OperationalActor } from './operational/authz';
import { assertCaptureAccess } from './capture-access';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import type { VoucherDocument } from '@/lib/threadflo/voucher-config';
import { detectedPurchaseColour } from '@/lib/threadflo/purchase-colour-read';
import type { ClothingProfile } from '@/lib/smart-capture/validation';

export async function resolvePurchaseColours(actor: OperationalActor, doc: VoucherDocument) {
  if (!doc || doc.form !== 'pe' || !doc.h || !Array.isArray(doc.lines) || doc.lines.length > 150 || typeof doc.id !== 'string')
    throw new AuthError('Invalid purchase.', 400);
  if (Number(doc.h.item_identity_version) === 3) return resolveRetailPurchase(actor,doc);
  assertOperationRole(actor.role, 'purchase_inward');
  const db = createSupabaseAdminClient(), entity = String(doc.h.company_entity_id || '');
  await assertCaptureAccess(db, actor, entity, 'invoice');
  const {data: profiles,error} = await db.from('clothing_profiles').select('id,line_id,document')
    .eq('business_id',actor.businessId).eq('user_id',actor.userId).eq('entity_id',entity).eq('target_type','draft').eq('target_id',doc.id).limit(150);
  if (error) throw new AuthError('Could not read purchase photos. Retry before posting.',503);
  const photoPairs = doc.lines.flatMap(line => {
    const profile = profiles?.find(p => p.line_id === line.id);
    const asset = String(line.visualImageId || String(line.photo || '').match(/\/assets\/([0-9a-f-]{36})$/i)?.[1] || '');
    return profile && asset ? [{profile:profile.id,asset}] : [];
  });
  const colours = await purchasePhotoColours(actor,entity,photoPairs);
  for (const line of doc.lines) {
    const profile = profiles?.find(p => p.line_id === line.id);
    const assetId = String(line.visualImageId || String(line.photo || '').match(/\/assets\/([0-9a-f-]{36})$/i)?.[1] || '');
    line.colour = profile && assetId ? (detectedPurchaseColour(profile.document as ClothingProfile,assetId) || colours[assetId] || '') : '';
    line.colourSource = line.colour ? 'read' : undefined;
    line.clothingProfileId = profile?.id;
  }
  // Resolve a known supplier using the existing exact GST identity, never a similar name.
  if (!doc.h.party && /^[0-9A-Z]{15}$/.test(String(doc.h.supplier_gstin || '').trim().toUpperCase())) {
    const {data,error} = await db.from('external_parties').select('id,name,gstin,metadata').eq('business_group_id',actor.businessGroupId)
      .ilike('gstin',String(doc.h.supplier_gstin).trim()).in('party_type',['supplier','manufacturer']).limit(2);
    if (error) throw new AuthError('Supplier lookup unavailable.',503);
    if (data && data.length > 1) throw new AuthError('Resolve duplicate suppliers with this GSTIN before posting.',409);
    if (data?.[0]) Object.assign(doc.h,{party:data[0].id,supplier_name:data[0].name,purchase_supplier_state:'matched'});
  }
  let {data,error:previewError} = await db.rpc('preview_colour_purchase',{p_business:actor.businessId,p_group:actor.businessGroupId,p_document:doc});
  if (previewError) throw new AuthError('Colour-aware naming is unavailable. Apply migration 061 and retry; your draft is retained.',503);
  let categoryChanged=false;
  for(const line of doc.lines){const category=purchaseProduct(data.rule as ItemNamingRule,line.category,line.name);if(category!==String(line.category||'')){line.category=category;categoryChanged=true;}}
  if(categoryChanged){const preview=await db.rpc('preview_colour_purchase',{p_business:actor.businessId,p_group:actor.businessGroupId,p_document:doc});if(preview.error)throw new AuthError('Item naming unavailable.',503);data=preview.data;}
  Object.assign(doc.h,{item_naming_rule:JSON.stringify(data.rule),item_identity_version:2});
  doc.lines = data.lines;
  return doc;
}
