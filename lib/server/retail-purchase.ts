import { AuthError } from './auth';
import { assertCaptureAccess } from './capture-access';
import { assertOperationRole, type OperationalActor } from './operational/authz';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { purchaseProduct, type ItemNamingRule } from '@/lib/threadflo/item-naming';
import type { VoucherDocument } from '@/lib/threadflo/voucher-config';
import { purchasePostFailure } from '@/lib/threadflo/purchase-post-errors';

/** Exact design matching only; model colour suggestions never classify received stock. */
export async function resolveRetailPurchase(actor: OperationalActor, doc: VoucherDocument) {
  assertOperationRole(actor.role, 'purchase_inward');
  const db = createSupabaseAdminClient(), entity = String(doc.h.company_entity_id || '');
  await assertCaptureAccess(db, actor, entity, 'invoice');
  const capability = await db.rpc('retail_workflow_version');
  if (capability.error || capability.data !== 1) throw new AuthError('This workflow needs the retail database update. Your draft and photos are retained.', 503);
  if (!doc.h.party && /^[0-9A-Z]{15}$/.test(String(doc.h.supplier_gstin || '').trim().toUpperCase())) {
    const result = await db.from('external_parties').select('id,name,gstin').eq('business_group_id', actor.businessGroupId)
      .ilike('gstin', String(doc.h.supplier_gstin).trim()).in('party_type',['supplier','manufacturer']).limit(2);
    if (result.error) throw new AuthError('Supplier lookup unavailable.',503);
    if ((result.data?.length || 0)>1) throw new AuthError('Choose the correct supplier before recording.',409);
    if (result.data?.[0]) Object.assign(doc.h,{party:result.data[0].id,supplier_name:result.data[0].name,purchase_supplier_state:'matched'});
  }
  const preview = await db.rpc('preview_retail_purchase',{p_business:actor.businessId,p_group:actor.businessGroupId,p_document:doc});
  if (preview.error) {
    const failure = purchasePostFailure(preview.error, 3);
    throw new AuthError(failure.code === 'same_article_selection_conflict' ? failure.message : 'Could not verify invoice designs. Your draft is retained; retry matching.',409);
  }
  doc.h.item_naming_rule=JSON.stringify(preview.data.rule);
  doc.lines=preview.data.lines;
  let inferred=false;
  for (const line of doc.lines) if (!line.category){line.category=purchaseProduct(preview.data.rule as ItemNamingRule,'',line.name)||'Uncategorised';inferred=true;}
  if(inferred){const final=await db.rpc('preview_retail_purchase',{p_business:actor.businessId,p_group:actor.businessGroupId,p_document:doc});if(final.error)throw new AuthError('Could not verify item codes. Retry matching.',409);doc.lines=final.data.lines;}
  return doc;
}
