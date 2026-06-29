/** General invoice line classification, structured parsing, reconciliation, and supplier matching. */

import {
  normalizeGstin,
  normalizeInvoiceDate,
  normalizeText,
  normalizeUnit,
  toOcrNumber,
} from "@/lib/invoice-utils";

export type InvoiceLineType =
  | "product"
  | "charge"
  | "tax"
  | "discount"
  | "roundoff"
  | "total"
  | "note"
  | "ignored";

export type InvoiceDocumentType =
  | "invoice"
  | "packing_slip"
  | "bill"
  | "delivery_challan"
  | "unknown";

export type LineConfidence = "high" | "medium" | "low";

export type StructuredInvoiceLine = {
  line_type: InvoiceLineType;
  description: string;
  supplier_item_code?: string | null;
  hsn_sac?: string | null;
  quantity?: number | null;
  unit?: string | null;
  rate?: number | null;
  discount_percent?: number | null;
  discount_amount?: number | null;
  tax_rate?: number | null;
  tax_amount?: number | null;
  taxable_amount?: number | null;
  line_total?: number | null;
  charge_type?: string | null;
  confidence: LineConfidence;
  needs_review: boolean;
  classification_reason?: string | null;
  row_index?: number | null;
};

export type StructuredInvoiceSummary = {
  subtotal?: number | null;
  taxable_total?: number | null;
  charges_total?: number | null;
  discount_total?: number | null;
  tax_total?: number | null;
  cgst_total?: number | null;
  sgst_total?: number | null;
  igst_total?: number | null;
  round_off?: number | null;
  net_amount?: number | null;
  reconciliation_status?: "matched" | "mismatch" | "unknown";
  reconciliation_difference?: number | null;
};

export type StructuredInvoice = {
  supplier: {
    name?: string | null;
    gstin?: string | null;
    pan?: string | null;
    address?: string | null;
    phone?: string | null;
    email?: string | null;
  };
  buyer: {
    name?: string | null;
    gstin?: string | null;
    address?: string | null;
  };
  ship_to: {
    name?: string | null;
    gstin?: string | null;
    address?: string | null;
  };
  invoice: {
    document_type: InvoiceDocumentType;
    invoice_number?: string | null;
    invoice_date?: string | null;
    transport?: string | null;
    agent?: string | null;
    notes?: string | null;
  };
  lines: StructuredInvoiceLine[];
  summary: StructuredInvoiceSummary;
};

export type ClassifiedLineResult = {
  line_type: InvoiceLineType;
  confidence: LineConfidence;
  needs_review: boolean;
  charge_type?: string | null;
  classification_reason: string;
  normalized: Partial<StructuredInvoiceLine>;
};

export type SupplierMatchResult = {
  supplier_id: string | null;
  supplier_name: string | null;
  confidence: LineConfidence;
  match_reason: string;
  is_unmatched: boolean;
};

const CHARGE_KEYWORDS = [
  "freight", "courier", "transport", "shipping", "delivery", "packing", "handling",
  "loading", "forwarding", "insurance", "cartage", "carriage", "octroi", "hamali",
  "freight on sale", "freight charges",
];

const TAX_KEYWORDS = [
  "gst", "cgst", "sgst", "igst", "tax", "output tax", "input tax", "vat", "cess",
  "output igst", "output cgst", "output sgst",
];

const ROUNDOFF_KEYWORDS = ["round off", "roundoff", "rounding", "rounded", "round-off"];

const TOTAL_KEYWORDS = [
  "total", "subtotal", "sub total", "net amount", "grand total", "amount chargeable",
  "taxable total", "invoice total", "gross total", "amount in words", "chargeable",
];

const DISCOUNT_KEYWORDS = ["discount", "scheme", "less:", "less ", "rebate", "cash discount"];

const NOTE_KEYWORDS = [
  "bank", "ifsc", "account no", "account number", "terms", "conditions", "declaration",
  "authorised signatory", "authorized signatory", "original", "duplicate", "triplicate",
  "page ", "pay in favour", "beneficiary", "msme", "udyam", "pan:",
];

function containsKeyword(text: string, keywords: string[]) {
  return keywords.some((keyword) => text.includes(keyword));
}

function looksLikeProductRow(row: Record<string, unknown>) {
  const qty = toOcrNumber(row.quantity ?? row.qty);
  const unit = String(row.unit ?? row.uom ?? "").trim();
  const rate = toOcrNumber(row.rate ?? row.unit_rate ?? row.price);
  const hsn = String(row.hsn_sac ?? row.hsn_code ?? row.hsn ?? "").trim();
  const code = String(row.supplier_item_code ?? row.supplier_code ?? row.item_code ?? "").trim();
  const desc = normalizeText(row.description ?? row.raw_description ?? row.item);
  if (!desc) return false;
  if (containsKeyword(desc, [...TOTAL_KEYWORDS, ...TAX_KEYWORDS, ...NOTE_KEYWORDS, ...ROUNDOFF_KEYWORDS])) return false;
  if (qty !== null && qty > 0 && (unit || rate !== null || hsn || code)) return true;
  if (hsn && rate !== null && qty !== null) return true;
  return Boolean(code && rate !== null);
}

function detectChargeType(description: string): string | null {
  const text = normalizeText(description);
  for (const keyword of CHARGE_KEYWORDS) {
    if (text.includes(keyword)) return keyword;
  }
  return null;
}

export function classifyInvoiceLine(
  rawLine: Record<string, unknown>,
  invoiceContext: { rowIndex: number; totalRows: number; inSummarySection?: boolean },
): ClassifiedLineResult {
  const description = String(
    rawLine.description ?? rawLine.raw_description ?? rawLine.item ?? rawLine.item_name ?? rawLine.particulars ?? "",
  ).trim();
  const text = normalizeText(description);
  const aiType = normalizeText(rawLine.line_type);
  const qty = toOcrNumber(rawLine.quantity ?? rawLine.qty);
  const unit = String(rawLine.unit ?? rawLine.uom ?? "").trim();
  const rate = toOcrNumber(rawLine.rate ?? rawLine.unit_rate ?? rawLine.price);
  const lineTotal = toOcrNumber(rawLine.line_total ?? rawLine.total ?? rawLine.amount ?? rawLine.taxable_amount);
  const taxRate = toOcrNumber(rawLine.tax_rate ?? rawLine.gst_rate ?? rawLine.gst_percent);
  const taxAmount = toOcrNumber(rawLine.tax_amount ?? rawLine.tax ?? rawLine.igst_amount);
  const inSummarySection = invoiceContext.inSummarySection || invoiceContext.rowIndex >= Math.max(1, invoiceContext.totalRows - 6);

  const normalized: Partial<StructuredInvoiceLine> = {
    description: description || "Invoice line",
    supplier_item_code: String(rawLine.supplier_item_code ?? rawLine.supplier_code ?? rawLine.item_code ?? "").trim() || null,
    hsn_sac: String(rawLine.hsn_sac ?? rawLine.hsn_code ?? rawLine.hsn ?? "").trim() || null,
    quantity: qty,
    unit: unit ? normalizeUnit(unit) : null,
    rate,
    discount_percent: toOcrNumber(rawLine.discount_percent ?? rawLine.discount ?? rawLine.disc_percent),
    discount_amount: toOcrNumber(rawLine.discount_amount),
    tax_rate: taxRate,
    tax_amount: taxAmount,
    taxable_amount: toOcrNumber(rawLine.taxable_amount ?? rawLine.taxable_amt ?? rawLine.taxable_value),
    line_total: lineTotal,
    row_index: invoiceContext.rowIndex,
  };

  if (aiType && ["product", "charge", "tax", "discount", "roundoff", "total", "note", "ignored"].includes(aiType)) {
    const chargeType = aiType === "charge" ? detectChargeType(description) || String(rawLine.charge_type || "charge") : null;
    return {
      line_type: aiType as InvoiceLineType,
      confidence: String(rawLine.confidence || "medium") as LineConfidence,
      needs_review: Boolean(rawLine.needs_review) || (aiType === "product" && inSummarySection),
      charge_type: chargeType,
      classification_reason: `AI classified as ${aiType}`,
      normalized: { ...normalized, line_type: aiType as InvoiceLineType, charge_type: chargeType },
    };
  }

  if (!description) {
    return { line_type: "ignored", confidence: "low", needs_review: true, classification_reason: "Empty description", normalized: { ...normalized, line_type: "ignored" } };
  }

  if (containsKeyword(text, NOTE_KEYWORDS) && !qty && !rate) {
    return { line_type: "note", confidence: "high", needs_review: false, classification_reason: "Matches note/bank/terms keywords", normalized: { ...normalized, line_type: "note" } };
  }

  if (containsKeyword(text, ROUNDOFF_KEYWORDS)) {
    return { line_type: "roundoff", confidence: "high", needs_review: false, classification_reason: "Round-off keyword", normalized: { ...normalized, line_type: "roundoff", line_total: lineTotal } };
  }

  const chargeType = detectChargeType(description);
  if (chargeType) {
    return {
      line_type: "charge",
      confidence: "high",
      needs_review: false,
      charge_type: chargeType,
      classification_reason: `Charge keyword: ${chargeType}`,
      normalized: { ...normalized, line_type: "charge", charge_type: chargeType },
    };
  }

  if (containsKeyword(text, TAX_KEYWORDS) && (taxRate !== null || taxAmount !== null || !qty)) {
    return { line_type: "tax", confidence: "high", needs_review: false, classification_reason: "Tax keyword or tax fields without product shape", normalized: { ...normalized, line_type: "tax" } };
  }

  if (containsKeyword(text, DISCOUNT_KEYWORDS)) {
    return { line_type: "discount", confidence: "medium", needs_review: false, classification_reason: "Discount keyword", normalized: { ...normalized, line_type: "discount" } };
  }

  if (containsKeyword(text, TOTAL_KEYWORDS) && (inSummarySection || !qty || !unit)) {
    return {
      line_type: "total",
      confidence: inSummarySection ? "high" : "medium",
      needs_review: !inSummarySection,
      classification_reason: "Total/subtotal keyword in summary area",
      normalized: { ...normalized, line_type: "total" },
    };
  }

  if (looksLikeProductRow(rawLine)) {
    const needsReview = inSummarySection || !qty || (!unit && !normalized.hsn_sac);
    return {
      line_type: "product",
      confidence: needsReview ? "medium" : "high",
      needs_review: needsReview,
      classification_reason: needsReview ? "Product-like row but in summary section or missing qty/unit" : "Product table shape",
      normalized: { ...normalized, line_type: "product" },
    };
  }

  if (lineTotal !== null && !qty && !unit && !rate) {
    if (containsKeyword(text, TAX_KEYWORDS)) {
      return { line_type: "tax", confidence: "medium", needs_review: true, classification_reason: "Amount-only tax-like row", normalized: { ...normalized, line_type: "tax" } };
    }
    if (inSummarySection) {
      return { line_type: "total", confidence: "low", needs_review: true, classification_reason: "Amount-only row in summary section", normalized: { ...normalized, line_type: "total" } };
    }
    return { line_type: "charge", confidence: "low", needs_review: true, charge_type: "other", classification_reason: "Amount-only non-product row", normalized: { ...normalized, line_type: "charge", charge_type: "other" } };
  }

  return {
    line_type: "ignored",
    confidence: "low",
    needs_review: true,
    classification_reason: "Could not classify confidently",
    normalized: { ...normalized, line_type: "ignored" },
  };
}

export function classifyInvoiceLines(
  rawLines: Array<Record<string, unknown>>,
  summaryStartIndex?: number,
): StructuredInvoiceLine[] {
  const start = summaryStartIndex ?? Math.max(0, rawLines.length - 6);
  return rawLines.map((row, index) => {
    const classified = classifyInvoiceLine(row, {
      rowIndex: index,
      totalRows: rawLines.length,
      inSummarySection: index >= start,
    });
    return {
      line_type: classified.line_type,
      description: classified.normalized.description || "Invoice line",
      supplier_item_code: classified.normalized.supplier_item_code ?? null,
      hsn_sac: classified.normalized.hsn_sac ?? null,
      quantity: classified.normalized.quantity ?? null,
      unit: classified.normalized.unit ?? null,
      rate: classified.normalized.rate ?? null,
      discount_percent: classified.normalized.discount_percent ?? null,
      discount_amount: classified.normalized.discount_amount ?? null,
      tax_rate: classified.normalized.tax_rate ?? null,
      tax_amount: classified.normalized.tax_amount ?? null,
      taxable_amount: classified.normalized.taxable_amount ?? null,
      line_total: classified.normalized.line_total ?? null,
      charge_type: classified.charge_type ?? null,
      confidence: classified.confidence,
      needs_review: classified.needs_review,
      classification_reason: classified.classification_reason,
      row_index: index,
    };
  });
}

export function reconcileInvoiceTotals(invoice: Pick<StructuredInvoice, "lines" | "summary">): StructuredInvoiceSummary {
  const summary = { ...invoice.summary };
  const productTaxable = invoice.lines
    .filter((line) => line.line_type === "product")
    .reduce((sum, line) => sum + Number(line.taxable_amount ?? ((Number(line.quantity || 0) * Number(line.rate || 0)) || 0)), 0);
  const chargeTotal = invoice.lines
    .filter((line) => line.line_type === "charge")
    .reduce((sum, line) => sum + Number(line.line_total ?? line.taxable_amount ?? line.rate ?? 0), 0);
  const discountTotal = invoice.lines
    .filter((line) => line.line_type === "discount")
    .reduce((sum, line) => sum + Math.abs(Number(line.line_total ?? line.discount_amount ?? 0)), 0);
  const taxFromLines = invoice.lines
    .filter((line) => line.line_type === "tax")
    .reduce((sum, line) => sum + Number(line.tax_amount ?? line.line_total ?? 0), 0);
  const taxTotal = taxFromLines || Number(summary.tax_total ?? summary.igst_total ?? 0);
  const roundOff = invoice.lines
    .filter((line) => line.line_type === "roundoff")
    .reduce((sum, line) => sum + Number(line.line_total ?? 0), Number(summary.round_off ?? 0));

  summary.subtotal = summary.subtotal ?? (productTaxable || null);
  summary.charges_total = summary.charges_total ?? (chargeTotal || null);
  summary.discount_total = summary.discount_total ?? (discountTotal || null);
  summary.tax_total = summary.tax_total ?? (taxTotal || null);
  summary.round_off = summary.round_off ?? (roundOff || null);

  const computedNet = productTaxable + chargeTotal - discountTotal + taxTotal + roundOff;
  const netAmount = summary.net_amount ?? null;

  if (netAmount !== null && computedNet > 0) {
    const diff = Math.round((netAmount - computedNet) * 100) / 100;
    summary.reconciliation_difference = diff;
    summary.reconciliation_status = Math.abs(diff) <= 1 ? "matched" : "mismatch";
  } else {
    summary.reconciliation_status = "unknown";
    summary.reconciliation_difference = null;
  }

  return summary;
}

function normalizeDocumentType(value: unknown): InvoiceDocumentType {
  const raw = normalizeText(value);
  if (raw.includes("packing")) return "packing_slip";
  if (raw.includes("challan")) return "delivery_challan";
  if (raw.includes("bill")) return "bill";
  if (raw.includes("invoice") || raw.includes("tax")) return "invoice";
  return "unknown";
}

function enrichPayloadWithFreightCharge(payload: Record<string, unknown>) {
  const freightAmount = toOcrNumber(payload.freight_amount ?? payload.freight ?? payload.freight_charges);
  if (!freightAmount || freightAmount <= 0) return payload;

  const existingLines = Array.isArray(payload.lines)
    ? [...payload.lines as Array<Record<string, unknown>>]
    : Array.isArray(payload.line_items)
      ? [...payload.line_items as Array<Record<string, unknown>>]
      : [];

  const freightLabel = String(payload.freight_label || payload.freight_description || "FREIGHT ON SALE").trim();
  const hasFreight = existingLines.some((row) => {
    const desc = normalizeText(row.description ?? row.raw_description ?? row.item);
    return detectChargeType(String(row.description ?? row.raw_description ?? "")) || desc.includes("freight");
  });

  if (hasFreight) return payload;

  existingLines.push({
    description: freightLabel,
    line_type: "charge",
    charge_type: "freight",
    line_total: freightAmount,
    taxable_amount: freightAmount,
    confidence: "high",
    needs_review: false,
  });

  return { ...payload, lines: existingLines };
}

export function parseStructuredInvoice(payload: Record<string, unknown>): StructuredInvoice {
  const enriched = enrichPayloadWithFreightCharge(payload);
  const rawLines = Array.isArray(enriched.lines)
    ? enriched.lines as Array<Record<string, unknown>>
    : Array.isArray(enriched.line_items)
      ? enriched.line_items as Array<Record<string, unknown>>
      : [];

  const classifiedLines = classifyInvoiceLines(rawLines);

  const summary: StructuredInvoiceSummary = {
    subtotal: toOcrNumber(enriched.subtotal ?? enriched.sub_total),
    taxable_total: toOcrNumber(enriched.taxable_total ?? enriched.taxable_value),
    charges_total: toOcrNumber(enriched.charges_total ?? enriched.freight_amount),
    discount_total: toOcrNumber(enriched.discount_total),
    tax_total: toOcrNumber(enriched.tax_total ?? enriched.total_tax),
    cgst_total: toOcrNumber(enriched.cgst_total ?? enriched.output_cgst),
    sgst_total: toOcrNumber(enriched.sgst_total ?? enriched.output_sgst),
    igst_total: toOcrNumber(enriched.igst_total ?? enriched.output_igst),
    round_off: toOcrNumber(enriched.round_off ?? enriched.roundoff),
    net_amount: toOcrNumber(enriched.net_amount ?? enriched.total ?? enriched.grand_total),
  };

  const supplierBlock = typeof enriched.supplier === "object" && enriched.supplier ? enriched.supplier as Record<string, unknown> : enriched;
  const buyerBlock = typeof enriched.buyer === "object" && enriched.buyer ? enriched.buyer as Record<string, unknown> : enriched;
  const shipBlock = typeof enriched.ship_to === "object" && enriched.ship_to ? enriched.ship_to as Record<string, unknown> : enriched;
  const invoiceBlock = typeof enriched.invoice === "object" && enriched.invoice ? enriched.invoice as Record<string, unknown> : enriched;

  const structured: StructuredInvoice = {
    supplier: {
      name: String(supplierBlock.name ?? supplierBlock.supplier_name ?? enriched.supplier_name ?? "").trim() || null,
      gstin: normalizeGstin(supplierBlock.gstin ?? supplierBlock.gstin_supplier ?? enriched.gstin_supplier),
      pan: String(supplierBlock.pan ?? supplierBlock.supplier_pan ?? enriched.supplier_pan ?? "").trim() || null,
      address: String(supplierBlock.address ?? supplierBlock.supplier_address ?? enriched.supplier_address ?? "").trim() || null,
      phone: String(supplierBlock.phone ?? supplierBlock.supplier_phone ?? enriched.supplier_phone ?? "").trim() || null,
      email: String(supplierBlock.email ?? supplierBlock.supplier_email ?? enriched.supplier_email ?? "").trim() || null,
    },
    buyer: {
      name: String(buyerBlock.name ?? buyerBlock.buyer_name ?? enriched.buyer_name ?? "").trim() || null,
      gstin: normalizeGstin(buyerBlock.gstin ?? buyerBlock.gstin_buyer ?? enriched.gstin_buyer),
      address: String(buyerBlock.address ?? buyerBlock.buyer_address ?? enriched.buyer_address ?? "").trim() || null,
    },
    ship_to: {
      name: String(shipBlock.name ?? shipBlock.consignee_name ?? "").trim() || null,
      gstin: normalizeGstin(shipBlock.gstin ?? shipBlock.consignee_gstin),
      address: String(shipBlock.address ?? shipBlock.consignee_address ?? "").trim() || null,
    },
    invoice: {
      document_type: normalizeDocumentType(invoiceBlock.document_type ?? enriched.document_type),
      invoice_number: String(invoiceBlock.invoice_number ?? enriched.invoice_number ?? enriched.bill_number ?? "").trim() || null,
      invoice_date: normalizeInvoiceDate(invoiceBlock.invoice_date ?? enriched.invoice_date ?? enriched.bill_date),
      transport: String(invoiceBlock.transport ?? enriched.transport ?? enriched.courier ?? "").trim() || null,
      agent: String(invoiceBlock.agent ?? enriched.agent ?? "").trim() || null,
      notes: String(invoiceBlock.notes ?? enriched.notes ?? "").trim() || null,
    },
    lines: classifiedLines,
    summary: reconcileInvoiceTotals({ lines: classifiedLines, summary }),
  };

  return structured;
}

export function matchSupplierFromInvoice(
  parsedSupplier: StructuredInvoice["supplier"],
  existingSuppliers: Array<{ id: string; name: string; gstin?: string | null; phone?: string | null; notes?: string | null }>,
): SupplierMatchResult {
  const gstin = normalizeGstin(parsedSupplier.gstin);
  if (gstin) {
    const byGstin = existingSuppliers.find((party) => normalizeGstin(party.gstin) === gstin);
    if (byGstin) {
      return { supplier_id: byGstin.id, supplier_name: byGstin.name, confidence: "high", match_reason: "GSTIN exact match", is_unmatched: false };
    }
  }

  const targetName = normalizeText(parsedSupplier.name);
  if (targetName) {
    const exact = existingSuppliers.find((party) => normalizeText(party.name) === targetName);
    if (exact) {
      return { supplier_id: exact.id, supplier_name: exact.name, confidence: "high", match_reason: "Name exact match", is_unmatched: false };
    }

    const partial = existingSuppliers.find((party) => {
      const name = normalizeText(party.name);
      return name.includes(targetName) || targetName.includes(name);
    });
    if (partial) {
      return { supplier_id: partial.id, supplier_name: partial.name, confidence: "medium", match_reason: "Name partial match", is_unmatched: false };
    }

    const aliasMatch = existingSuppliers.find((party) => {
      const notes = normalizeText(party.notes);
      return notes.includes(targetName);
    });
    if (aliasMatch) {
      return { supplier_id: aliasMatch.id, supplier_name: aliasMatch.name, confidence: "medium", match_reason: "Alias in supplier notes", is_unmatched: false };
    }
  }

  if (parsedSupplier.phone) {
    const phone = parsedSupplier.phone.replace(/\D/g, "");
    const byPhone = existingSuppliers.find((party) => String(party.phone || "").replace(/\D/g, "") === phone);
    if (byPhone) {
      return { supplier_id: byPhone.id, supplier_name: byPhone.name, confidence: "medium", match_reason: "Phone match", is_unmatched: false };
    }
  }

  return {
    supplier_id: null,
    supplier_name: parsedSupplier.name || null,
    confidence: parsedSupplier.name || gstin ? "low" : "low",
    match_reason: parsedSupplier.name || gstin ? "No matching supplier found" : "Supplier not extracted",
    is_unmatched: true,
  };
}

export function structuredInvoiceToLegacyOcr(structured: StructuredInvoice) {
  return {
    document_type: structured.invoice.document_type,
    supplier_name: structured.supplier.name,
    gstin_supplier: structured.supplier.gstin,
    supplier_pan: structured.supplier.pan,
    supplier_address: structured.supplier.address,
    supplier_phone: structured.supplier.phone,
    supplier_email: structured.supplier.email,
    buyer_name: structured.buyer.name,
    gstin_buyer: structured.buyer.gstin,
    buyer_address: structured.buyer.address,
    invoice_number: structured.invoice.invoice_number,
    invoice_date: structured.invoice.invoice_date,
    transport: structured.invoice.transport,
    agent: structured.invoice.agent,
    notes: structured.invoice.notes,
    subtotal: structured.summary.subtotal,
    taxable_total: structured.summary.taxable_total,
    tax_total: structured.summary.tax_total,
    igst_total: structured.summary.igst_total,
    cgst_total: structured.summary.cgst_total,
    sgst_total: structured.summary.sgst_total,
    round_off: structured.summary.round_off,
    total: structured.summary.net_amount,
    freight_amount: structured.summary.charges_total,
    structured_invoice: structured,
    line_items: structured.lines.filter((line) => line.line_type === "product").map((line) => ({
      raw_description: line.description,
      supplier_code: line.supplier_item_code,
      quantity: line.quantity,
      unit: line.unit,
      rate: line.rate,
      discount_percent: line.discount_percent,
      hsn_code: line.hsn_sac,
      gst_rate: line.tax_rate,
      tax: line.tax_amount,
      line_total: line.line_total ?? line.taxable_amount,
      line_type: line.line_type,
    })),
    all_lines: structured.lines,
    summary: structured.summary,
  };
}

export function isProductMappableLine(line: Pick<StructuredInvoiceLine, "line_type">) {
  return line.line_type === "product";
}

export const LINE_TYPE_OPTIONS: Array<{ value: InvoiceLineType; label: string }> = [
  { value: "product", label: "Product line" },
  { value: "charge", label: "Charge" },
  { value: "tax", label: "Tax" },
  { value: "discount", label: "Discount" },
  { value: "roundoff", label: "Round-off" },
  { value: "total", label: "Total / summary" },
  { value: "note", label: "Note / terms" },
  { value: "ignored", label: "Ignore" },
];
