import type { InvoiceOCRLineItem } from "@/lib/invoice-ocr";
import { calculate, number, validateVoucher, type VoucherDocument, type VoucherLine } from './voucher-config';

export type PurchaseStage = 'draft' | 'received' | 'posted';
export function purchaseStage(doc: VoucherDocument): PurchaseStage {
  return doc.h.purchase_stage === 'received' ? 'received' : doc.confirmed ? 'posted' : 'draft';
}
export function invoiceInterstate(doc: VoucherDocument) {
  if(doc.h.tax_treatment==='igst')return true;
  if(doc.h.tax_treatment==='cgst_sgst')return false;
  const printed=doc.extractedInvoice?.tax_summary;
  if((printed?.igst??0)>0&&!((printed?.cgst??0)>0||(printed?.sgst??0)>0))return true;
  if(((printed?.cgst??0)>0||(printed?.sgst??0)>0)&&!(printed?.igst??0))return false;
  if(doc.extractedInvoice?.items.some(line=>(line.igst_percent??0)>0)&&!doc.extractedInvoice.items.some(line=>(line.cgst_percent??0)>0||(line.sgst_percent??0)>0))return true;
  const supplier = String(doc.h.supplier_gstin || '').trim();
  const buyer = String(doc.h.buyer_gstin || doc.extractedInvoice?.buyer?.gstin || '').trim();
  return Boolean(supplier && buyer && supplier.slice(0, 2) !== buyer.slice(0, 2));
}
export function invoiceTaxSummary(doc: VoucherDocument) {
  const totals = calculate(doc, invoiceInterstate(doc));
  const groups = new Map<string, { hsn: string; rate: number; taxable: number; tax: number }>();
  for (const line of totals.lines) {
    const rate = doc.h.reverse ? 0 : number(line.gst), hsn = String(line.hsn || '—');
    const key = `${hsn}:${rate}`, current = groups.get(key) || { hsn, rate, taxable: 0, tax: 0 };
    const taxable = line.taxable - (totals.goodsTaxable > 0 ? totals.overallDiscount * line.taxable / totals.goodsTaxable : 0);
    current.taxable += taxable; current.tax += taxable * rate / 100; groups.set(key, current);
  }
  const goodsTax=totals.lines.reduce((sum,line)=>sum+line.tax,0),defaultRate=totals.goodsTaxable>0?goodsTax/totals.goodsTaxable*100:0;
  for(const [field,label] of [['freight','FREIGHT'],['packing','PACKING'],['other_ch','OTHER CHARGES']]){
    const taxable=number(doc.h[field]);if(!taxable)continue;
    const raw=doc.h[`${field}_gst`],rate=doc.h.reverse?0:raw!==undefined&&raw!==''?number(raw):defaultRate;
    groups.set(`charge:${field}`,{hsn:label,rate,taxable,tax:taxable*rate/100});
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
/** An empty serialized array is not an attached supplier invoice. */
export function hasPurchaseSource(doc:VoucherDocument):boolean {
  if(doc.sourceUrl)return true;
  try{const pages=JSON.parse(String(doc.h.capture_pages||'[]'));return Array.isArray(pages)&&pages.length>0;}catch{return false;}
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
  if(!Number.isFinite(amount)||amount<0)return 'Amount needs review';
  const paise=Math.round(amount*100),rupees=Math.floor(paise/100),fraction=paise%100;
  return `Rupees ${words(rupees)}${fraction?` and ${words(fraction)} Paise`:''} only`;
}

// Older capture drafts kept the reviewed invoice and the printed page on each line.
// Read a legacy line only when the supplier code and page identify one source and one draft row.
export function capturedPurchaseLine(doc: VoucherDocument, line: VoucherLine): InvoiceOCRLineItem | undefined {
  if (doc.capturedPurchaseLines) return doc.capturedPurchaseLines[line.id];
  if (!doc.extractedInvoice || !line.sourcePage || !line.supplierCode) return;
  if (doc.lines.filter(row => row.supplierCode === line.supplierCode && row.sourcePage === line.sourcePage).length !== 1) return;
  const matches = doc.extractedInvoice.items.filter(row =>
    row.supplier_item_code === line.supplierCode && row.page_number === Number(line.sourcePage));
  if (matches.length !== 1) return;
  const source = matches[0];
  const splitTax = [source.cgst_percent, source.sgst_percent, source.igst_percent];
  return {
    supplier_code: source.supplier_item_code, raw_description: source.description,
    quantity: source.quantity, rate: source.rate, unit: source.unit, hsn_code: source.hsn_sac,
    discount_percent: source.discount_percent ?? (source.discount_amount != null && source.quantity && source.rate
      ? source.discount_amount / (source.quantity * source.rate) * 100 : null),
    gst_rate: source.gst_percent ?? (splitTax.some(value => value != null)
      ? splitTax.reduce<number>((sum, value) => sum + (value ?? 0), 0) : null),
  };
}
