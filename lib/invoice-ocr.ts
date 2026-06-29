/** Shared invoice OCR types and normalization for Indian GST invoices / packing slips. */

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
  agent?: string | null;
  reverse_charge?: boolean | null;
  line_items: InvoiceOCRLineItem[];
  freight_amount?: number | null;
  freight_label?: string | null;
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
};

export function toOcrNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const parsed = Number(value.replace(/,/g, "").replace(/[^\d.-]/g, ""));
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function normalizeGstin(value: unknown): string | null {
  const raw = String(value || "").trim().toUpperCase().replace(/\s+/g, "");
  return raw || null;
}

/** Parse Indian invoice dates (DD/MM/YYYY, DD-MM-YYYY) to ISO YYYY-MM-DD. */
export function normalizeInvoiceDate(value: unknown): string | null {
  const raw = String(value || "").trim();
  if (!raw) return null;

  const isoMatch = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (isoMatch) return raw;

  const dmy = raw.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/);
  if (dmy) {
    const day = dmy[1].padStart(2, "0");
    const month = dmy[2].padStart(2, "0");
    const year = dmy[3].length === 2 ? `20${dmy[3]}` : dmy[3];
    return `${year}-${month}-${day}`;
  }

  const parsed = new Date(raw);
  if (!Number.isNaN(parsed.getTime())) return parsed.toISOString().slice(0, 10);
  return raw;
}

export function normalizeUnit(value: unknown): string {
  const unit = String(value || "pcs").trim().toLowerCase();
  if (unit === "pc" || unit === "piece" || unit === "pieces") return "pcs";
  return unit || "pcs";
}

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

function normalizeLineItem(item: unknown, hsnSummary: Record<string, unknown>, index: number): InvoiceOCRLineItem {
  const row = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
  const gstRate = inferGstRate(row, hsnSummary);
  const discount = toOcrNumber(row.discount_percent ?? row.discount ?? row.disc_percent ?? row.disc);
  const taxable = toOcrNumber(row.taxable_amount ?? row.taxable_amt ?? row.taxable_value);
  const description = String(row.raw_description || row.description || row.item || row.item_name || "").trim();

  return {
    line_number: toOcrNumber(row.line_number ?? row.no ?? row.sno) ?? index + 1,
    raw_description: description || null,
    supplier_code: String(row.supplier_code || row.item_code || row.code || row.barcode || description || "").trim() || null,
    note: String(row.note || row.remarks || "").trim() || null,
    quantity: toOcrNumber(row.quantity ?? row.qty),
    unit: normalizeUnit(row.unit ?? row.uom),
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
    is_freight: Boolean(row.is_freight) || /freight/i.test(description),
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
  const hsnSummary = typeof payload.hsn_summary === "object" && payload.hsn_summary
    ? payload.hsn_summary as Record<string, unknown>
    : {};

  const rawLines = Array.isArray(payload.line_items) ? payload.line_items : [];
  const lineItems = rawLines.map((item, index) => normalizeLineItem(item, hsnSummary, index));

  const freightAmount = toOcrNumber(payload.freight_amount ?? payload.freight ?? payload.freight_charges);
  const freightLabel = String(payload.freight_label || payload.freight_description || "FREIGHT ON SALE").trim();
  const hasFreightLine = lineItems.some((line) => line.is_freight);
  if (freightAmount && freightAmount > 0 && !hasFreightLine) {
    const freightGst = toOcrNumber(payload.freight_gst_rate) ?? inferFreightGstRate(hsnSummary, lineItems);
    lineItems.push({
      line_number: lineItems.length + 1,
      raw_description: freightLabel,
      supplier_code: "FREIGHT",
      note: null,
      quantity: 1,
      unit: "pcs",
      rate: freightAmount,
      discount_percent: 0,
      taxable_amount: freightAmount,
      hsn_code: lineItems[0]?.hsn_code || null,
      gst_rate: freightGst,
      line_total: freightAmount,
      is_freight: true,
    });
  }

  const supplierName = String(payload.supplier_name || payload.seller_name || payload.vendor_name || "").trim();
  const supplierGuess = String(payload.supplier_guess || supplierName || "").trim();

  return {
    document_type: String(payload.document_type || payload.invoice_type || "").trim() || null,
    invoice_number: String(payload.invoice_number || payload.bill_number || payload.invoice_no || "").trim() || null,
    invoice_date: normalizeInvoiceDate(payload.invoice_date || payload.bill_date || payload.date),
    supplier_name: supplierName || null,
    supplier_guess: supplierGuess || null,
    supplier_address: String(payload.supplier_address || payload.seller_address || "").trim() || null,
    supplier_phone: String(payload.supplier_phone || payload.seller_phone || "").trim() || null,
    supplier_email: String(payload.supplier_email || payload.seller_email || "").trim() || null,
    supplier_pan: String(payload.supplier_pan || payload.seller_pan || payload.pan_supplier || "").trim() || null,
    gstin_supplier: normalizeGstin(payload.gstin_supplier || payload.supplier_gstin || payload.seller_gstin),
    msme_number: String(payload.msme_number || payload.udyam_number || "").trim() || null,
    buyer_name: String(payload.buyer_name || payload.consignee_name || payload.receiver_name || "").trim() || null,
    buyer_address: String(payload.buyer_address || payload.consignee_address || payload.receiver_address || "").trim() || null,
    buyer_state_code: String(payload.buyer_state_code || payload.state_code || "").trim() || null,
    buyer_phone: String(payload.buyer_phone || payload.consignee_phone || "").trim() || null,
    buyer_pan: String(payload.buyer_pan || payload.buyer_pan_number || "").trim() || null,
    gstin_buyer: normalizeGstin(payload.gstin_buyer || payload.buyer_gstin || payload.consignee_gstin),
    transport: String(payload.transport || payload.transporter || payload.courier || "").trim() || null,
    agent: String(payload.agent || "").trim() || null,
    reverse_charge: typeof payload.reverse_charge === "boolean"
      ? payload.reverse_charge
      : String(payload.reverse_charge || "").toLowerCase() === "yes",
    line_items: lineItems,
    freight_amount: freightAmount,
    freight_label: freightLabel || null,
    subtotal: toOcrNumber(payload.subtotal ?? payload.sub_total ?? payload.item_total),
    taxable_total: toOcrNumber(payload.taxable_total ?? payload.taxable_value),
    tax_total: toOcrNumber(payload.tax_total ?? payload.total_tax ?? payload.igst_total),
    igst_total: toOcrNumber(payload.igst_total ?? payload.output_igst),
    cgst_total: toOcrNumber(payload.cgst_total ?? payload.output_cgst),
    sgst_total: toOcrNumber(payload.sgst_total ?? payload.output_sgst),
    round_off: toOcrNumber(payload.round_off ?? payload.roundoff),
    total: toOcrNumber(payload.total ?? payload.net_amount ?? payload.grand_total),
    amount_in_words: String(payload.amount_in_words || payload.total_in_words || "").trim() || null,
    hsn_summary: hsnSummary,
    bank_details: normalizeBankDetails(payload.bank_details),
    terms: String(payload.terms || payload.terms_and_conditions || "").trim() || null,
    notes: String(payload.notes || payload.invoice_note || "").trim() || null,
  };
}

function inferFreightGstRate(hsnSummary: Record<string, unknown>, lines: InvoiceOCRLineItem[]): number | null {
  for (const line of lines) {
    if (line.gst_rate) return line.gst_rate;
    if (!line.hsn_code) continue;
    const summary = hsnSummary[line.hsn_code];
    if (summary && typeof summary === "object") {
      const rate = toOcrNumber((summary as Record<string, unknown>).igst_rate ?? (summary as Record<string, unknown>).gst_rate);
      if (rate !== null) return rate;
    }
  }
  return null;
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
