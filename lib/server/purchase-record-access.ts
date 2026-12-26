import { AuthError } from './auth';
import { assertCaptureAccess } from './capture-access';
import { draftPeople } from './purchase-to-check';
import type { OperationalActor } from './operational/authz';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { validPurchaseBranch } from '@/lib/threadflo/purchase-branch';
import type { VoucherDocument } from '@/lib/threadflo/voucher-config';

type DB = ReturnType<typeof createSupabaseAdminClient>;
type Receipt = { document: VoucherDocument; stage: 'received' | 'posted'; purchase_id: string; received_by: string };

export async function assertReceiptAccess(db: DB, actor: OperationalActor, receipt: Receipt) {
  await assertCaptureAccess(db, actor, String(receipt.document.h.company_entity_id || ''), 'invoice');
}

export async function purchaseDraftAccess(db: DB, actor: OperationalActor, draftId: string, entity: string) {
  if (!validPurchaseBranch(draftId)) throw new AuthError('Invalid invoice identifier.', 400);
  await assertCaptureAccess(db, actor, entity, 'invoice');
  const receipt = await db.from('purchase_invoice_receipts').select('document,stage,purchase_id,received_by')
    .eq('business_id', actor.businessId).eq('business_group_id', actor.businessGroupId)
    .eq('draft_id', draftId).maybeSingle();
  if (receipt.error) throw new AuthError('Could not check invoice visibility. Keep the draft and retry.', 503);
  if (receipt.data) {
    if (receipt.data.document.h.company_entity_id !== entity) throw new AuthError('Invoice not found.', 404);
    return receipt.data as Receipt;
  }

  const [voucher, legacy] = await Promise.all([
    db.from('voucher_drafts').select('user_id').eq('business_id', actor.businessId)
      .eq('document->>id', draftId).neq('user_id', actor.userId).limit(1).maybeSingle(),
    db.from('draft_purchases').select('created_by').eq('business_id', actor.businessId)
      .eq('id', draftId).maybeSingle(),
  ]);
  if (voucher.error || legacy.error) throw new AuthError('Could not check invoice visibility. Keep the draft and retry.', 503);
  if ((voucher.data && !(await draftPeople(db, actor, draftId)).length) || (legacy.data && legacy.data.created_by !== actor.userId)) throw new AuthError('Invoice not found.', 404);
  return null;
}
