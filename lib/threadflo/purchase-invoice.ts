import { calculate, number, validateVoucher, type VoucherDocument } from './voucher-config';

export type PurchaseStage = 'draft' | 'received' | 'posted';
export function purchaseStage(doc: VoucherDocument): PurchaseStage {
  return doc.h.purchase_stage === 'received' ? 'received' : doc.confirmed ? 'posted' : 'draft';
}
export function invoiceInterstate(doc: VoucherDocument) {
  const supplier = String(doc.h.supplier_gstin || '').trim();
  const buyer = String(doc.h.buyer_gstin || '').trim();
  return Boolean(supplier && buyer && supplier.slice(0, 2) !== buyer.slice(0, 2));
}
export function invoiceTaxSummary(doc: VoucherDocument) {
  const totals = calculate(doc, invoiceInterstate(doc));
  const groups = new Map<string, { hsn: string; rate: number; taxable: number; tax: number }>();
  for (const line of totals.lines) {
    const rate = doc.h.reverse ? 0 : number(line.gst), hsn = String(line.hsn || '—');
    const key = `${hsn}:${rate}`, current = groups.get(key) || { hsn, rate, taxable: 0, tax: 0 };
    const taxable = line.taxable + (totals.goodsTaxable > 0 ? totals.charges * line.taxable / totals.goodsTaxable : 0);
    current.taxable += taxable; current.tax += taxable * rate / 100; groups.set(key, current);
  }
  return Array.from(groups.values());
}
export function invoiceMismatch(doc: VoucherDocument) {
  return doc.sourceTotal !== undefined && Math.abs(number(doc.sourceTotal) - calculate(doc, invoiceInterstate(doc)).net) > 1;
}
export function receiptIdentity(doc: VoucherDocument) {
  return JSON.stringify({ supplier: doc.h.party, entity: doc.h.company_entity_id, location: doc.h.godown,
    invoice: doc.h.bill_no, lines: doc.lines.map(l => ({ id: l.id, pid: l.pid, itemMasterId: l.itemMasterId, qty: number(l.qty), unit: l.unit })) });
}
export function validatePurchaseAction(doc: VoucherDocument, action: 'receive' | 'post') {
  if (!doc || doc.form !== 'pe' || !doc.h || !Array.isArray(doc.lines) || doc.lines.length > 150) throw new Error('Invalid purchase invoice');
  const errors = validateVoucher(doc);
  if (doc.sourceTotal !== undefined && (!Number.isFinite(doc.sourceTotal) || doc.sourceTotal < 0)) errors.push('Enter a valid supplier invoice total.');
  if (doc.lines.some(l => !l.name.trim() || number(l.qty) <= 0)) errors.push('Every item needs a name and positive quantity.');
  if (action === 'post' && invoiceMismatch(doc)) errors.push('Settle the supplier invoice total before posting.');
  if (errors.length) throw new Error(errors.join(' '));
}
export function amountInWords(amount: number): string {
  const ones = ['Zero','One','Two','Three','Four','Five','Six','Seven','Eight','Nine','Ten','Eleven','Twelve','Thirteen','Fourteen','Fifteen','Sixteen','Seventeen','Eighteen','Nineteen'];
  const tens = ['','','Twenty','Thirty','Forty','Fifty','Sixty','Seventy','Eighty','Ninety'];
  function words(n: number): string {
    if (n < 20) return ones[n];
    if (n < 100) return tens[Math.floor(n / 10)] + (n % 10 ? ` ${ones[n % 10]}` : '');
    for (const [size, label] of [[10000000,'Crore'],[100000,'Lakh'],[1000,'Thousand'],[100,'Hundred']] as const) {
      if (n >= size) return `${words(Math.floor(n / size))} ${label}${n % size ? ` ${words(n % size)}` : ''}`;
    }
    return '';
  }
  return Number.isFinite(amount) && amount >= 0 ? `Rupees ${words(Math.round(amount))} only` : 'Amount needs review';
}
