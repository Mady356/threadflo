/** Shared invoice OCR types and normalization for Indian GST invoices / packing slips. */

import {
  parseStructuredInvoice,
  structuredInvoiceToLegacyOcr,
  type StructuredInvoice,
  type StructuredInvoiceLine,
  type StructuredInvoiceSummary,
} from "@/lib/invoice-classification";
import {
  normalizeGstin,
  normalizeInvoiceDate,
  normalizeUnit,
  toOcrNumber,
} from "@/lib/invoice-utils";

export { normalizeGstin, normalizeInvoiceDate, normalizeUnit, toOcrNumber } from "@/lib/invoice-utils";

export type InvoiceOCRLineItem = {
  line_number?: number | null;
  raw_description?: string | null;
  supplier_code?: string | null;
  note?: string | null;
  quantity?: number | null;
  unit?: string | null;
  rate?: number | null;
  discount_percent?: number | null;
  taxable_amount?: number | null;
  hsn_code?: string | null;
  gst_rate?: number | null;
  igst_amount?: number | null;
  cgst_amount?: number | null;
  sgst_amount?: number | null;
  tax?: number | null;
  line_total?: number | null;
  is_freight?: boolean;
};

export type InvoiceOCRBankDetails = {
  account_name?: string | null;
  bank_name?: string | null;
  branch?: string | null;
  account_number?: string | null;
  ifsc?: string | null;
};

export type NormalizedInvoiceOCR = {
  document_type?: string | null;
  invoice_number?: string | null;
  invoice_date?: string | null;
  supplier_name?: string | null;
  supplier_guess?: string | null;
  supplier_address?: string | null;
  supplier_phone?: string | null;
  supplier_email?: string | null;
  supplier_pan?: string | null;
  gstin_supplier?: string | null;
  msme_number?: string | null;
  buyer_name?: string | null;
  buyer_address?: string | null;
  buyer_state_code?: string | null;
  buyer_phone?: string | null;
  buyer_pan?: string | null;
  gstin_buyer?: string | null;
  transport?: string | null;
  lr_no?: string | null;
  lr_date?: string | null;
  vehicle?: string | null;
  eway?: string | null;
  parcels?: number | null;
  weight?: number | null;
  agent?: string | null;
  reverse_charge?: boolean | null;
  line_items: InvoiceOCRLineItem[];
  freight_amount?: number | null;
  freight_label?: string | null;
  discount_total?: number | null;
  subtotal?: number | null;
  taxable_total?: number | null;
  tax_total?: number | null;
  igst_total?: number | null;
  cgst_total?: number | null;
  sgst_total?: number | null;
  round_off?: number | null;
  total?: number | null;
  amount_in_words?: string | null;
  hsn_summary?: Record<string, unknown>;
  bank_details?: InvoiceOCRBankDetails | null;
  terms?: string | null;
  notes?: string | null;
  all_lines?: StructuredInvoiceLine[];
  structured_invoice?: StructuredInvoice;
  summary?: StructuredInvoiceSummary;
};

function inferGstRate(row: Record<string, unknown>, hsnSummary: Record<string, unknown>): number | null {
  const direct = toOcrNumber(row.gst_rate ?? row.gst_percent ?? row.igst_rate ?? row.igst_percent);
  if (direct !== null) return direct;

  const hsn = String(row.hsn_code || row.hsn || "").trim();
  if (!hsn) return null;

  const summary = hsnSummary[hsn];
  if (!summary || typeof summary !== "object") return null;
  const entry = summary as Record<string, unknown>;
  return toOcrNumber(entry.igst_rate ?? entry.gst_rate ?? entry.cgst_rate ?? entry.sgst_rate);
}

function normalizeLineItem(item: unknown, hsnSummary: Record<string, unknown>, index: number, reviewedContract: boolean): InvoiceOCRLineItem {
  const row = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
  const gstRate = inferGstRate(row, hsnSummary);
  const discount = toOcrNumber(row.discount_percent ?? row.discount ?? row.disc_percent ?? row.disc);
  const taxable = toOcrNumber(row.taxable_amount ?? row.taxable_amt ?? row.taxable_value);
  const description = String(row.raw_description || row.description || row.item || row.item_name || "").trim();

  return {
    line_number: toOcrNumber(row.line_number ?? row.no ?? row.sno) ?? index + 1,
    raw_description: description || null,
    supplier_code: String(row.supplier_code || row.item_code || row.code || row.barcode || (reviewedContract ? "" : description)).trim() || null,
    note: String(row.note || row.remarks || "").trim() || null,
    quantity: toOcrNumber(row.quantity ?? row.qty),
    unit: reviewedContract && row.unit == null ? null : normalizeUnit(row.unit ?? row.uom),
    rate: toOcrNumber(row.rate ?? row.unit_rate ?? row.price),
    discount_percent: discount,
    taxable_amount: taxable,
    hsn_code: String(row.hsn_code || row.hsn || row.hsn_sac || "").trim() || null,
    gst_rate: gstRate,
    igst_amount: toOcrNumber(row.igst_amount ?? row.igst),
    cgst_amount: toOcrNumber(row.cgst_amount ?? row.cgst),
    sgst_amount: toOcrNumber(row.sgst_amount ?? row.sgst),
    tax: toOcrNumber(row.tax ?? row.tax_amount),
    line_total: toOcrNumber(row.line_total ?? row.total ?? row.amount ?? taxable),
    is_freight: !reviewedContract && (Boolean(row.is_freight) || /freight/i.test(description)),
  };
}

function normalizeBankDetails(value: unknown): InvoiceOCRBankDetails | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  return {
    account_name: String(row.account_name || row.pay_in_favour_of || row.beneficiary || "").trim() || null,
    bank_name: String(row.bank_name || row.bank || "").trim() || null,
    branch: String(row.branch || "").trim() || null,
    account_number: String(row.account_number || row.account_no || "").trim() || null,
    ifsc: String(row.ifsc || row.ifsc_code || "").trim() || null,
  };
}

export function normalizeIndianInvoicePayload(payload: Record<string, unknown>): NormalizedInvoiceOCR {
  const reviewedContract = payload.contract === "purchase_invoice_v1";
  const transport = payload.transport && typeof payload.transport === 'object' ? payload.transport as Record<string,unknown> : {};
  const text = (...values:unknown[]) => values.find(v=>typeof v==='string'&&v.trim()) as string | undefined;
  const hsnSummary = typeof payload.hsn_summary === "object" && payload.hsn_summary
    ? payload.hsn_summary as Record<string, unknown>
    : {};

  const structured = parseStructuredInvoice(payload);
  const legacy = structuredInvoiceToLegacyOcr(structured);
  const productLines = reviewedContract && Array.isArray(payload.line_items) ? payload.line_items : legacy.line_items;
  const lineItems = (productLines || []).map((item, index) => normalizeLineItem(item, hsnSummary, index, reviewedContract));

  const supplierName = String(legacy.supplier_name || payload.supplier_name || "").trim();
  const supplierGuess = String(payload.supplier_guess || supplierName || "").trim();
  const freightLine = structured.lines.find((line) => line.line_type === "charge" && /freight|shipping|transport|delivery|carriage|cartage/i.test(`${line.charge_type || ""} ${line.description}`));
  const freightAmount = toOcrNumber(reviewedContract ? payload.freight_amount : payload.freight_amount ?? payload.freight ?? freightLine?.line_total ?? freightLine?.taxable_amount ?? legacy.freight_amount);
  const freightLabel = String(payload.freight_label || payload.freight_description || "FREIGHT ON SALE").trim();

  return {
    document_type: String(legacy.document_type || payload.document_type || "").trim() || null,
    invoice_number: legacy.invoice_number || null,
    invoice_date: legacy.invoice_date || null,
    supplier_name: supplierName || null,
    supplier_guess: supplierGuess || null,
    supplier_address: legacy.supplier_address || null,
    supplier_phone: legacy.supplier_phone || null,
    supplier_email: legacy.supplier_email || null,
    supplier_pan: legacy.supplier_pan || null,
    gstin_supplier: legacy.gstin_supplier || null,
    msme_number: String(payload.msme_number || payload.udyam_number || "").trim() || null,
    buyer_name: legacy.buyer_name || null,
    buyer_address: legacy.buyer_address || null,
    buyer_state_code: String(payload.buyer_state_code || payload.state_code || "").trim() || null,
    buyer_phone: String(payload.buyer_phone || payload.consignee_phone || "").trim() || null,
    buyer_pan: String(payload.buyer_pan || payload.buyer_pan_number || "").trim() || null,
    gstin_buyer: legacy.gstin_buyer || null,
    transport: text(transport.transporter,payload.transporter,payload.transporter_name,typeof payload.transport==='string'?payload.transport:null,typeof payload.transport==='object'?null:legacy.transport)?.trim() || null,
    lr_no: text(payload.lr_no,transport.lr_no,payload.gr_no,payload.consignment_number)?.trim() || null,
    lr_date: normalizeInvoiceDate(text(payload.lr_date,transport.lr_date,payload.gr_date)),
    vehicle: text(payload.vehicle,transport.vehicle,payload.vehicle_number)?.trim() || null,
    eway: text(payload.eway,transport.eway,payload.eway_bill_number)?.trim() || null,
    parcels: toOcrNumber(payload.parcels??transport.parcels??payload.packages),
    weight: toOcrNumber(payload.weight??transport.weight??payload.weight_kg),
    agent: legacy.agent || null,
    reverse_charge: typeof payload.reverse_charge === "boolean"
      ? payload.reverse_charge
      : reviewedContract ? null : String(payload.reverse_charge || "").toLowerCase() === "yes",
    line_items: lineItems,
    all_lines: structured.lines,
    structured_invoice: structured,
    summary: structured.summary,
    freight_amount: freightAmount,
    freight_label: freightLabel || null,
    discount_total: toOcrNumber(payload.discount_total ?? structured.summary.discount_total),
    subtotal: legacy.subtotal ?? null,
    taxable_total: legacy.taxable_total ?? null,
    tax_total: legacy.tax_total ?? null,
    igst_total: legacy.igst_total ?? null,
    cgst_total: legacy.cgst_total ?? null,
    sgst_total: legacy.sgst_total ?? null,
    round_off: legacy.round_off ?? null,
    total: legacy.total ?? null,
    amount_in_words: String(payload.amount_in_words || payload.total_in_words || "").trim() || null,
    hsn_summary: hsnSummary,
    bank_details: normalizeBankDetails(payload.bank_details),
    terms: String(payload.terms || payload.terms_and_conditions || "").trim() || null,
    notes: legacy.notes || String(payload.notes || payload.invoice_note || "").trim() || null,
  };
}

/** Extract financial year token like 26-27 from invoice numbers such as MB/26-27/000711. */
export function extractEntryYearFromInvoiceNumber(invoiceNumber?: string | null): string | null {
  if (!invoiceNumber) return null;
  const match = invoiceNumber.match(/(\d{2})-(\d{2})/);
  if (!match) return null;
  return `${match[1]}-${match[2]}`;
}

export function matchSupplierId(
  parties: Array<{ id: string; name: string; gstin?: string | null }>,
  result: { supplier_name?: string | null; gstin_supplier?: string | null },
): string | null {
  const gstin = normalizeGstin(result.gstin_supplier);
  if (gstin) {
    const byGstin = parties.find((party) => normalizeGstin(party.gstin) === gstin);
    if (byGstin) return byGstin.id;
  }

  const supplierName = String(result.supplier_name || "").trim().toLowerCase();
  if (!supplierName) return null;

  const exact = parties.find((party) => party.name.trim().toLowerCase() === supplierName);
  if (exact) return exact.id;

  const partial = parties.find((party) => {
    const name = party.name.trim().toLowerCase();
    return name.includes(supplierName) || supplierName.includes(name);
  });
  return partial?.id || null;
}

export function buildInvoiceOcrNotes(result: Pick<NormalizedInvoiceOCR, "document_type" | "transport" | "buyer_name" | "amount_in_words" | "terms" | "notes" | "round_off">): string {
  const parts: string[] = [];
  if (result.document_type) parts.push(`Doc: ${result.document_type}`);
  if (result.transport) parts.push(`Transport: ${result.transport}`);
  if (result.buyer_name) parts.push(`Buyer: ${result.buyer_name}`);
  if (result.amount_in_words) parts.push(result.amount_in_words);
  if (result.terms) parts.push(result.terms);
  if (result.notes) parts.push(result.notes);
  if (result.round_off !== null && result.round_off !== undefined) parts.push(`Round off: ${result.round_off}`);
  return parts.join(" · ");
}
