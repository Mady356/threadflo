import { AuthError } from './auth';
import { assertCaptureAccess } from './capture-access';
import type { OperationalActor } from './operational/authz';
import type { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { purchaseEntryErrors } from '@/lib/threadflo/purchase-entry';
import { mayCheckPurchases, type PurchaseToCheck } from '@/lib/threadflo/purchase-to-check';
import { draftTotal } from '@/lib/threadflo/purchase-worklist';
import type { VoucherDocument } from '@/lib/threadflo/voucher-config';

type DB = ReturnType<typeof createSupabaseAdminClient>;
type Saved = { user_id: string; draft_key: string; document: VoucherDocument };
const unread = () => new AuthError('Could not read this purchase. Nothing was changed. Try again.', 503);

/**
 * Who has worked on a purchase draft, if this person works on it too: the author, and whoever checked and saved it. The
 * first is the one whose saved copy this person uses, as in public.purchase_draft_holder(). Empty when the draft is
 * somebody's private work, or not there.
 */
export async function draftPeople(db: DB, actor: OperationalActor, draftId: string): Promise<string[]> {
  const { data, error } = await db.from('voucher_drafts').select('user_id,sent:document->h->>sent_to_check')
    .eq('business_id', actor.businessId).eq('document->>id', draftId).eq('document->>form', 'pe').limit(20);
  if (error) throw unread();
  const own = data.filter(row => row.user_id === actor.userId), sent = data.filter(row => row.sent);
  if (!own.length && !(mayCheckPurchases(actor.role) && sent.length)) return [];
  return [...new Set([...own, ...sent].map(row => row.user_id))];
}

/** Somebody else's copy, by its key, for the person checking it. Null once it was taken back or saved. */
export async function copyToCheck(db: DB, actor: OperationalActor, key: string): Promise<string | null> {
  if (!mayCheckPurchases(actor.role)) return null;
  const { data, error } = await db.from('voucher_drafts').select('user_id,id:document->>id,entity:document->h->>company_entity_id')
    .eq('business_id', actor.businessId).eq('draft_key', key).eq('document->>form', 'pe')
    .not('document->h->>sent_to_check', 'is', null).limit(1).maybeSingle();
  if (error) throw unread();
  if (!data) return null;
  const saved = await db.from('purchase_invoice_receipts').select('draft_id').eq('business_id', actor.businessId).eq('draft_id', data.id).maybeSingle();
  if (saved.error) throw unread();
  if (saved.data) return null;
  await assertCaptureAccess(db, actor, String(data.entity || ''), 'invoice');
  return data.user_id;
}

/** Purchases waiting to be checked in one branch, oldest first: everyone's for the people who check, a person's own for the rest. */
export async function purchasesToCheck(db: DB, actor: OperationalActor, entity: string): Promise<PurchaseToCheck[]> {
  let sent = db.from('voucher_drafts').select('user_id,draft_key,document').eq('business_id', actor.businessId)
    .eq('document->>form', 'pe').eq('document->h->>company_entity_id', entity).not('document->h->>sent_to_check', 'is', null);
  if (!mayCheckPurchases(actor.role)) sent = sent.eq('user_id', actor.userId);
  const { data, error } = await sent.order('document->h->>sent_to_check').limit(200);
  if (error) throw unread();
  const rows = data as Saved[], ids = rows.map(row => row.document.id);
  if (!ids.length) return [];
  const [saved, discarded] = await Promise.all([
    db.from('purchase_invoice_receipts').select('draft_id').eq('business_id', actor.businessId).in('draft_id', ids),
    db.from('purchase_draft_discards').select('draft_id').eq('business_id', actor.businessId).in('draft_id', ids),
  ]);
  if (saved.error || discarded.error) throw unread();
  const done = new Set([...saved.data, ...discarded.data].map(row => row.draft_id));
  return rows.filter(row => !done.has(row.document.id)).map(({ user_id, draft_key, document }) => ({
    id: document.id, key: draft_key, author: user_id, mine: user_id === actor.userId, by: String(document.h.sent_to_check_by || 'Purchase staff'),
    sentAt: String(document.h.sent_to_check), supplier: String(document.h.supplier_name || 'Supplier not selected'),
    invoice: String(document.h.bill_no || 'Invoice not added'), items: document.lines.length, total: draftTotal(document),
  }));
}

/** The author sends a finished purchase to be checked, or takes it back to change it. */
export async function sendPurchaseToCheck(db: DB, actor: OperationalActor, draftId: string, send: boolean) {
  const ready = await db.rpc('purchase_to_check_version');
  if (ready.error || ready.data !== 1) throw new AuthError('Sending a purchase to be checked needs a database update first. Your draft is kept.', 503);
  const own = await db.from('voucher_drafts').select('document').eq('business_id', actor.businessId).eq('user_id', actor.userId)
    .eq('document->>id', draftId).eq('document->>form', 'pe').order('saved_at', { ascending: false }).limit(1).maybeSingle();
  if (own.error) throw unread();
  const document = own.data?.document as VoucherDocument | undefined;
  if (!document) throw new AuthError('This purchase is not saved yet. Save the draft, then try again.', 404);
  await assertCaptureAccess(db, actor, String(document.h.company_entity_id || ''), 'invoice');
  const missing = send ? purchaseEntryErrors(document) : [];
  if (missing.length) throw new AuthError(missing.join(' '), 400);
  const { data, error } = await db.rpc('purchase_to_check', { p_business: actor.businessId, p_actor: actor.userId, p_draft: draftId, p_send: send });
  if (error?.message.includes('purchase_to_check_saved')) throw new AuthError('This purchase is already saved. Open it from Purchase records.', 409);
  if (error?.message.includes('purchase_to_check_missing')) throw new AuthError('This draft was deleted.', 410);
  if (error?.message.includes('purchase_to_check_denied')) throw new AuthError('Your access changed. Ask the owner to check it.', 403);
  if (error) throw unread();
  return data as { sent: boolean };
}
