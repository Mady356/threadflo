import { AuthError } from './auth';
import type { OperationalActor } from './operational/authz';
import type { createSupabaseAdminClient } from '@/lib/supabase/admin';
import type { PurchaseRecordSummary } from '@/lib/threadflo/purchase-worklist';

/** Enrich only the already-authorized recorded page. No draft or financial writes. */
export async function enrichPurchaseRecords(
  db: ReturnType<typeof createSupabaseAdminClient>,
  actor: OperationalActor,
  entity: string,
  receipts: Array<{ purchase_id: string; [key: string]: unknown }>,
) {
  const ids = [...new Set(receipts.map((receipt) => receipt.purchase_id))];
  if (!ids.length) return receipts;
  const [purchases, originals] = await Promise.all([
    db.from('purchase_entries')
      .select('id,invoice_number,invoice_date,total,purchase_line_items(quantity,unit)')
      .eq('business_group_id', actor.businessGroupId)
      .eq('company_entity_id', entity)
      .in('id', ids),
    db.from('purchase_invoice_receipts')
      .select('purchase_id,header:document->h')
      .eq('business_id', actor.businessId)
      .eq('document->h->>company_entity_id', entity)
      .in('purchase_id', ids),
  ]);
  if (purchases.error || originals.error)
    throw new AuthError('Recorded purchase details unavailable. Retry loading Purchase records.', 503);
  const byId = new Map((purchases.data || []).map((purchase) => [purchase.id, purchase])),
    headers = new Map((originals.data || []).map((original) => [original.purchase_id, original.header]));
  return receipts.map((receipt) => {
    const purchase = byId.get(receipt.purchase_id);
    if (!purchase) return receipt;
    const header = headers.get(receipt.purchase_id) as { vchr?: unknown } | undefined,
      reference = typeof header?.vchr === 'string' && header.vchr.trim() && header.vchr !== 'Auto on confirmation'
        ? header.vchr : null,
      totals = new Map<string | null, number>();
    for (const line of purchase.purchase_line_items || []) {
      const quantity = line.quantity == null ? NaN : Number(line.quantity),
        unit = typeof line.unit === 'string' && line.unit ? line.unit : null;
      if (Number.isFinite(quantity) && quantity >= 0)
        totals.set(unit, (totals.get(unit) || 0) + quantity);
    }
    const value = purchase.total == null ? NaN : Number(purchase.total),
      summary: PurchaseRecordSummary = {
        reference,
        invoice: purchase.invoice_number,
        invoiceDate: purchase.invoice_date ?? null,
        quantities: [...totals].map(([unit, quantity]) => ({ unit, quantity })),
        total: Number.isFinite(value) ? value : null,
      };
    return { ...receipt, summary };
  });
}
