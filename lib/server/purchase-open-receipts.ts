import { AuthError } from './auth';
import type { OperationalActor } from './operational/authz';
import type { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { openReceipt, type OpenPurchaseReceipt } from '@/lib/threadflo/purchase-worklist';

const RECENT = 200;

/** Recorded purchases with goods still to arrive, newest first. Read only.
 * Looks at this branch's latest recorded purchases, the same limit as the worklist. */
export async function openPurchaseReceipts(
  db: ReturnType<typeof createSupabaseAdminClient>,
  actor: OperationalActor,
  entity: string,
): Promise<OpenPurchaseReceipt[]> {
  const receipts = await db.from('purchase_invoice_receipts')
    .select('purchase_id,received_at,header:document->h,lines:document->lines')
    .eq('business_id', actor.businessId)
    .eq('stage', 'posted')
    .eq('document->h->>company_entity_id', entity)
    // Only this version can take a later receipt on the same purchase.
    .eq('document->h->>purchase_receiving_version', '1')
    .order('received_at', { ascending: false })
    .limit(RECENT);
  if (receipts.error) throw new AuthError('Purchases still to arrive are unavailable. Retry.', 503);
  const open = (receipts.data || []).flatMap(row => openReceipt(row) || []);
  if (!open.length) return [];
  const confirmed = await db.from('purchase_entries')
    .select('id')
    .eq('business_group_id', actor.businessGroupId)
    .eq('company_entity_id', entity)
    .eq('status', 'confirmed')
    .in('id', open.map(row => row.purchaseId));
  if (confirmed.error) throw new AuthError('Purchases still to arrive are unavailable. Retry.', 503);
  const live = new Set((confirmed.data || []).map(row => String(row.id)));
  return open.filter(row => live.has(row.purchaseId));
}
