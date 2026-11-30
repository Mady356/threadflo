import { reviewInvoice, type Invoice, type ReviewIssue, parseInvoice } from "../vision/contracts";

// charges: an unreadable printed freight/packing amount must be confirmed, not posted as 0.
const FINANCIAL = /quantity|rate|tax|total|discount|invoice_number|grand_total|line_amount|charges/;

export type ReviewHold = { field: string; message: string };

export function financialHolds(issues: ReviewIssue[]): ReviewHold[] {
  return issues.filter((issue) => FINANCIAL.test(issue.field) || /missing|differ|reconcile|required/i.test(issue.message)).map((issue) => ({ field: issue.field, message: issue.message }));
}

export function tryParseInvoice(payload: unknown): Invoice | null {
  try {
    return parseInvoice(payload);
  } catch {
    return null;
  }
}

/** Map the strict invoice into the fields the purchase form already reads. Nulls stay null. */
export function invoiceToPurchaseFields(invoice: Invoice, documentReference: string) {
  const issues = reviewInvoice(invoice);
  const holds = financialHolds(issues);
  const chargeRate=(kind:'freight'|'packing'|'other')=>{
    const rows=(invoice.charges||[]).filter(c=>c.kind===kind),base=rows.reduce((n,c)=>n+(c.amount??0),0);
    return rows.length&&base>0&&rows.every(c=>c.amount!==null&&c.gst_percent!==null)?rows.reduce((n,c)=>n+c.amount!*c.gst_percent!,0)/base:null;
  };
  // A printed charge whose amount is unreadable stays unknown; it never becomes 0. No charge row observed sums to 0.
  const chargeAmount=(kind:'freight'|'packing'|'other')=>{
    const rows=(invoice.charges||[]).filter(c=>c.kind===kind);
    return rows.some(c=>c.amount===null)?null:rows.reduce((sum,c)=>sum+c.amount!,0);
  };
  return {
    contract: "purchase_invoice_v1" as const,
    document_reference: documentReference,
    invoice_review: invoice,
    due_date: invoice.invoice.due_date,
    currency: invoice.invoice.currency,
    terms: invoice.payment_terms,
    supplier_email: invoice.supplier.email??null,
    buyer_name: invoice.buyer?.name??null,
    buyer_address: invoice.buyer?.address??null,
    place_of_supply: invoice.invoice.place_of_supply??null,
    irn: invoice.invoice.irn??null,
    reverse_charge: invoice.invoice.reverse_charge??false,
    remarks: invoice.remarks??null,
    freight_payer: invoice.transport?.freight_payer??null,
    supplier_state: invoice.supplier.state,
    discount_total: invoice.totals.discount,
    freight_amount: chargeAmount('freight'),
    freight_gst: chargeRate('freight'),
    packing_gst: chargeRate('packing'),
    other_ch_gst: chargeRate('other'),
    packing_amount: chargeAmount('packing'),
    other_charge_amount: chargeAmount('other'),
    document_type: invoice.document_type,
    transport: invoice.transport?.transporter ?? null,
    lr_no: invoice.transport?.lr_no ?? null,
    lr_date: invoice.transport?.lr_date ?? null,
    vehicle: invoice.transport?.vehicle ?? null,
    eway: invoice.transport?.eway ?? null,
    parcels: invoice.transport?.parcels ?? null,
    weight: invoice.transport?.weight ?? null,
    invoice_number: invoice.invoice.invoice_number,
    invoice_date: invoice.invoice.invoice_date,
    supplier_name: invoice.supplier.name,
    gstin_supplier: invoice.supplier.gstin,
    gstin_buyer: invoice.buyer?.gstin ?? null,
    cgst_total: invoice.tax_summary?.cgst ?? null,
    sgst_total: invoice.tax_summary?.sgst ?? null,
    igst_total: invoice.tax_summary?.igst ?? null,
    supplier_address: invoice.supplier.address,
    supplier_phone: invoice.supplier.phone,
    subtotal: invoice.totals.subtotal,
    tax_total: invoice.totals.tax,
    round_off: invoice.totals.rounding,
    total: invoice.totals.grand_total,
    quality_issues: invoice.quality_issues,
    reconciliation: issues,
    review_holds: holds,
    posting_blocked: holds.length > 0 || invoice.quality_issues.some((issue) => issue === "unreadable" || issue === "blur"),
    line_items: invoice.items.map((line, index) => ({
      line_number: index + 1,
      line_type: "product",
      description: line.description,
      raw_description: line.description,
      supplier_code: line.supplier_item_code,
      supplier_item_code: line.supplier_item_code,
      hsn_code: line.hsn_sac,
      hsn_sac: line.hsn_sac,
      quantity: line.quantity,
      unit: line.unit,
      rate: line.rate,
      discount_percent: line.discount_percent ?? (line.discount_amount!==null && line.quantity && line.rate ? line.discount_amount/(line.quantity*line.rate)*100 : null),
      discount_amount: line.discount_amount,
      gst_rate: line.gst_percent ?? ([line.cgst_percent,line.sgst_percent,line.igst_percent].some(value=>value!==null) ? (line.cgst_percent??0)+(line.sgst_percent??0)+(line.igst_percent??0) : null),
      cgst_rate: line.cgst_percent,
      sgst_rate: line.sgst_percent,
      igst_rate: line.igst_percent,
      tax_amount: line.tax_amount,
      line_total: line.line_amount,
      page_number: line.page_number,
      confidence: line.confidence >= 0.85 ? "high" : "low",
      needs_review: line.confidence < 0.85 || line.quantity == null || line.rate == null,
      is_freight: false,
    })),
    notes: invoice.quality_issues.length ? `Document quality: ${invoice.quality_issues.join(", ")}. Review before posting.` : "Review the extracted invoice before confirming.",
  };
}

export type GoldLine = { description?: string | null; supplierCode?: string | null; quantity?: number | null; rate?: number | null };
export type GoldInvoice = {
  id: string;
  kind: "photographed" | "pdf" | "synthetic";
  supplier?: string | null;
  gstin?: string | null;
  invoiceNumber?: string | null;
  invoiceDate?: string | null;
  tax?: number | null;
  total?: number | null;
  lines: GoldLine[];
};

const eq = (left?: string | null, right?: string | null) => (left || "").trim().toLowerCase() === (right || "").trim().toLowerCase();
const num = (left?: number | null, right?: number | null) => left != null && right != null && Math.abs(left - right) <= 0.01;

export function scoreInvoiceExtraction(predicted: {
  supplier_name?: string | null;
  gstin_supplier?: string | null;
  invoice_number?: string | null;
  invoice_date?: string | null;
  tax_total?: number | null;
  total?: number | null;
  line_items?: Array<{ raw_description?: string | null; description?: string | null; supplier_code?: string | null; quantity?: number | null; rate?: number | null }>;
}, gold: GoldInvoice) {
  const lines = predicted.line_items || [];
  const fieldHits = [
    eq(predicted.supplier_name, gold.supplier),
    eq(predicted.gstin_supplier, gold.gstin),
    eq(predicted.invoice_number, gold.invoiceNumber),
    eq(predicted.invoice_date, gold.invoiceDate),
    num(predicted.tax_total, gold.tax),
    num(predicted.total, gold.total),
  ];
  let designHits = 0;
  let qtyRateHits = 0;
  let completeLines = 0;
  for (const expected of gold.lines) {
    const found = lines.find((line) => eq(line.supplier_code, expected.supplierCode) || eq(line.raw_description || line.description, expected.description));
    if (found && eq(found.supplier_code, expected.supplierCode)) designHits += 1;
    if (found && num(found.quantity, expected.quantity) && num(found.rate, expected.rate)) qtyRateHits += 1;
    if (found && eq(found.supplier_code, expected.supplierCode) && num(found.quantity, expected.quantity) && num(found.rate, expected.rate)) completeLines += 1;
  }
  const lineCount = gold.lines.length || 1;
  return {
    id: gold.id,
    kind: gold.kind,
    fieldAccuracy: fieldHits.filter(Boolean).length / fieldHits.length,
    designAccuracy: designHits / lineCount,
    quantityRateAccuracy: qtyRateHits / lineCount,
    lineAccuracy: completeLines / lineCount,
    supplierCorrect: eq(predicted.supplier_name, gold.supplier),
    taxCorrect: num(predicted.tax_total, gold.tax),
    totalCorrect: num(predicted.total, gold.total),
  };
}

export function summarizeEval(results: ReturnType<typeof scoreInvoiceExtraction>[], labeledReal: number) {
  const mean = (key: "fieldAccuracy" | "designAccuracy" | "quantityRateAccuracy" | "lineAccuracy") => results.length ? results.reduce((sum, row) => sum + row[key], 0) / results.length : null;
  return {
    documentsScored: results.length,
    realLabeledInvoices: labeledReal,
    benchmarkComplete: labeledReal >= 20,
    fieldAccuracy: mean("fieldAccuracy"),
    designAccuracy: mean("designAccuracy"),
    quantityRateAccuracy: mean("quantityRateAccuracy"),
    lineAccuracy: mean("lineAccuracy"),
    note: labeledReal >= 20 ? "First benchmark only. It does not prove general reliability." : "Fewer than 20 real labeled invoices. These scores are not a reliability claim.",
  };
}
