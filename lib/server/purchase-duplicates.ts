import {createSupabaseAdminClient} from '@/lib/supabase/admin';
import {assertCaptureAccess} from './capture-access';
import {AuthError} from './auth';
import {savedPurchaseFor} from '@/lib/buying-prices';
import type {OperationalActor} from './operational/authz';
import type {VoucherDocument} from '@/lib/threadflo/voucher-config';

export async function purchaseDuplicates(actor:OperationalActor, doc:VoucherDocument) {
  const db=createSupabaseAdminClient();
  let supplier=String(doc.h.party||'');
  if(!supplier&&doc.h.supplier_gstin){
    const found=await db.from('external_parties').select('id').eq('business_group_id',actor.businessGroupId).ilike('gstin',String(doc.h.supplier_gstin).trim()).limit(2);
    if(found.error)throw new AuthError('Could not find the existing supplier.',503);
    if(found.data?.length===1)supplier=found.data[0].id;
  }
  if(!supplier)return [];
  // Narrow on the server, escaping LIKE metacharacters; then compare trimmed values
  // literally to match the lifecycle's normalization (including padded old records).
  const escaped=String(doc.h.bill_no||'').trim().replace(/[\\%_]/g,'\\$&');
  const result=await db.from('purchase_entries').select('id,company_entity_id,invoice_number,status').eq('business_group_id',actor.businessGroupId).eq('supplier_id',supplier).ilike('invoice_number',`%${escaped}%`).limit(100);
  if(result.error)throw new AuthError('Could not load the existing invoice.',503);
  if(result.data?.length===100)throw new AuthError('Too many invoice matches. Review the purchase list.',409);
  const matches=(result.data||[]).filter(p=>!['cancelled','draft','pending_review'].includes(p.status)&&String(p.invoice_number||'').trim().toLowerCase()===String(doc.h.bill_no||'').trim().toLowerCase());
  if(matches.length>20)throw new AuthError('Too many matching invoices. Review the purchase list.',409);
  return Promise.all(matches.map(async p=>{
    await assertCaptureAccess(db,actor,p.company_entity_id,'invoice');
    const receipt=await db.from('purchase_invoice_receipts').select('document,stage').eq('business_id',actor.businessId).eq('purchase_id',p.id).maybeSingle();
    if(receipt.error)throw new AuthError('Could not load the saved invoice.',503);
    return {id:p.id,invoice:p.invoice_number,document:savedPurchaseFor(actor.role,receipt.data?.document as VoucherDocument|null),stage:receipt.data?.stage||p.status};
  }));
}
