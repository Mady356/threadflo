import type { VoucherDocument } from './voucher-config';

/** Defaults and opening a capture mode are not purchase data. */
export function hasPurchaseContent(doc: VoucherDocument): boolean {
  return Boolean(doc.recordId || doc.lines.length || doc.sourceUrl || doc.sourceTotal !== undefined ||
    ['purchase_user_edited', 'purchase_invoice_upload', 'invoice_ingestion', 'capture_run', 'party', 'supplier_name',
      'supplier_gstin', 'supplier_address', 'supplier_phone', 'bill_no', 'payment_terms',
      'freight', 'packing', 'other_ch', 'discount_ch', 'transporter', 'lr_no', 'vehicle', 'eway']
      .some(key => String(doc.h[key] ?? '').trim()));
}

/** Editing an earlier photo resumes the interrupted position, including skipped lines. */
export function photoReturnIndex(current: number, existingReturn: number | undefined): number {
  return existingReturn ?? current;
}
