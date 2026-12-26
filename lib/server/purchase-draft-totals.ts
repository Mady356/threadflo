import type { OperationalActor } from './operational/authz';
import type { createSupabaseAdminClient } from '@/lib/supabase/admin';
import type { VoucherDocument } from '@/lib/threadflo/voucher-config';
import { draftTotal } from '@/lib/threadflo/purchase-worklist';

type DraftRow = { draft_key: string; document: VoucherDocument };
/** Adds the amount to this person's own page of drafts. Read only. If it cannot
 * be worked out the draft is still listed, without an amount. */
export async function withDraftTotals<T extends DraftRow>(
  db: ReturnType<typeof createSupabaseAdminClient>,
  actor: OperationalActor,
  drafts: T[],
): Promise<Array<T & { draft_total?: number }>> {
  const missing = drafts.filter(row => row.document?.sourceTotal == null).map(row => row.draft_key);
  if (!missing.length) return drafts;
  const details = await db.from('voucher_drafts')
    .select('draft_key,document')
    .eq('business_id', actor.businessId)
    .eq('user_id', actor.userId)
    .in('draft_key', missing);
  if (details.error) return drafts;
  const totals = new Map((details.data || []).map(row => [row.draft_key, draftTotal(row.document as VoucherDocument)]));
  return drafts.map(row => ({ ...row, draft_total: totals.get(row.draft_key) }));
}
