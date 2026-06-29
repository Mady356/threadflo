import type { InvoiceLineType } from "@/lib/invoice-classification";

export type InvoiceConfirmLineInput = {
  line_type?: InvoiceLineType;
  description: string;
  supplier_item_code?: string | null;
  supplier_item_description?: string | null;
  quantity?: number;
  unit?: string;
  rate?: number;
  gst_rate?: number;
  hsn_code?: string | null;
  total?: number;
  charge_type?: string | null;
  confidence?: string | null;
  needs_review?: boolean;
  mapping_status?: "ignored" | "needs_review";
  mode?: string;
  allocations?: Array<{
    product_id?: string | null;
    product_version_id?: string | null;
    create_new?: boolean;
    name?: string | null;
    item_type?: string | null;
    category?: string | null;
    location_id?: string | null;
    quantity: number;
    unit: string;
  }>;
};

export type InvoiceConfirmPayload = {
  supplierId?: string | null;
  supplierName?: string | null;
  gstin?: string | null;
  invoiceNumber?: string | null;
  invoiceDate?: string | null;
  tax?: number | null;
  total?: number | null;
  lines: InvoiceConfirmLineInput[];
  invoice_summary?: Record<string, unknown> | null;
  ocr_payload?: Record<string, unknown> | null;
};

export type InvoiceConfirmValidationResult =
  | { ok: true; payload: InvoiceConfirmPayload }
  | { ok: false; error: string; field?: string };

const FINANCIAL_LINE_TYPES = new Set<InvoiceLineType>(["charge", "tax", "discount", "roundoff", "total", "note", "ignored"]);

function parseLineType(value: unknown): InvoiceLineType {
  const raw = String(value || "product").trim().toLowerCase();
  if (["product", "charge", "tax", "discount", "roundoff", "total", "note", "ignored"].includes(raw)) {
    return raw as InvoiceLineType;
  }
  return "product";
}

export function validateInvoiceConfirmPayload(input: unknown): InvoiceConfirmValidationResult {
  if (!input || typeof input !== "object") {
    return { ok: false, error: "Confirm Invoice failed because invoice data was incomplete." };
  }

  const body = input as Record<string, unknown>;
  const supplierId = String(body.supplierId || body.supplier_id || "").trim() || null;
  const supplierName = String(body.supplierName || body.supplier_name || "").trim() || null;
  const invoiceDate = String(body.invoiceDate || body.invoice_date || "").trim() || null;

  if (!supplierId && !supplierName) {
    return { ok: false, error: "Supplier is required before confirming the invoice.", field: "supplier" };
  }

  if (!invoiceDate) {
    return { ok: false, error: "Invoice date is required before confirming the invoice.", field: "invoiceDate" };
  }

  const rawLines = Array.isArray(body.lines) ? body.lines : [];
  if (!rawLines.length) {
    return { ok: false, error: "Add at least one invoice line before confirming.", field: "lines" };
  }

  const lines: InvoiceConfirmLineInput[] = [];
  let productLineCount = 0;

  for (let index = 0; index < rawLines.length; index += 1) {
    const row = rawLines[index];
    if (!row || typeof row !== "object") {
      return { ok: false, error: `Invoice line ${index + 1} is invalid.`, field: `lines.${index}` };
    }

    const line = row as Record<string, unknown>;
    const description = String(line.description || "").trim();
    const lineType = parseLineType(line.line_type || line.lineType);
    const mode = String(line.mode || line.mapping_status || "").trim();
    const isProductLine = lineType === "product" && mode !== "ignored";

    if (!description) {
      return { ok: false, error: `Invoice line ${index + 1} needs a description.`, field: `lines.${index}.description` };
    }

    const quantity = Number(line.quantity);
    const unit = String(line.unit || "").trim();

    if (isProductLine) {
      productLineCount += 1;
      if (!Number.isFinite(quantity) || quantity <= 0) {
        return { ok: false, error: `Product line ${index + 1} needs a valid quantity.`, field: `lines.${index}.quantity` };
      }
      if (!unit) {
        return { ok: false, error: `Product line ${index + 1} needs a unit.`, field: `lines.${index}.unit` };
      }
    }

    const allocations = Array.isArray(line.allocations)
      ? line.allocations.map((allocation) => {
        const entry = allocation as Record<string, unknown>;
        return {
          product_id: entry.product_id ? String(entry.product_id) : null,
          product_version_id: entry.product_version_id ? String(entry.product_version_id) : null,
          create_new: Boolean(entry.create_new),
          name: entry.name ? String(entry.name) : null,
          item_type: entry.item_type ? String(entry.item_type) : null,
          category: entry.category ? String(entry.category) : null,
          location_id: entry.location_id ? String(entry.location_id) : null,
          quantity: Number(entry.quantity || quantity || 1),
          unit: String(entry.unit || unit || "pcs"),
        };
      })
      : undefined;

    if (isProductLine && mode === "create_new") {
      const passportName = String(line.newName || line.passport_name || description).trim();
      const category = String(line.category || "").trim();
      const locationId = String(line.locationId || line.location_id || "").trim();
      if (!passportName) {
        return { ok: false, error: `Invoice line ${index + 1} needs a Product Passport name.`, field: `lines.${index}.newName` };
      }
      if (!category) {
        return { ok: false, error: `Invoice line ${index + 1} needs a category for the new Product Passport.`, field: `lines.${index}.category` };
      }
      if (!locationId) {
        return { ok: false, error: `Invoice line ${index + 1} needs a location for the new Product Passport.`, field: `lines.${index}.locationId` };
      }
    }

    if (isProductLine && mode === "link_existing") {
      const existingProductId = String(line.existingProductId || line.existing_product_id || "").trim();
      if (!existingProductId) {
        return { ok: false, error: `Invoice line ${index + 1} must link to an existing Product Passport.`, field: `lines.${index}.existingProductId` };
      }
    }

    lines.push({
      line_type: lineType,
      description,
      supplier_item_code: line.supplier_item_code || line.supplierItemCode ? String(line.supplier_item_code || line.supplierItemCode) : null,
      supplier_item_description: line.supplier_item_description || line.supplierItemDescription ? String(line.supplier_item_description || line.supplierItemDescription) : description,
      quantity: Number.isFinite(quantity) ? quantity : undefined,
      unit: unit || undefined,
      rate: Number(line.rate || 0),
      gst_rate: Number(line.gst_rate || line.gstRate || 0),
      hsn_code: line.hsn_code || line.hsnCode ? String(line.hsn_code || line.hsnCode) : null,
      total: Number(line.total || 0),
      charge_type: line.charge_type || line.chargeType ? String(line.charge_type || line.chargeType) : null,
      confidence: line.confidence ? String(line.confidence) : null,
      needs_review: Boolean(line.needs_review || line.needsReview),
      mapping_status: mode === "ignored" || FINANCIAL_LINE_TYPES.has(lineType) ? "ignored" : mode === "needs_review" ? "needs_review" : undefined,
      mode: FINANCIAL_LINE_TYPES.has(lineType) ? "ignored" : mode,
      allocations: isProductLine ? allocations : undefined,
    });
  }

  if (!productLineCount && !lines.some((line) => FINANCIAL_LINE_TYPES.has(line.line_type || "product"))) {
    return { ok: false, error: "Add at least one product or financial invoice line before confirming.", field: "lines" };
  }

  return {
    ok: true,
    payload: {
      supplierId,
      supplierName,
      gstin: String(body.gstin || body.gstin_supplier || "").trim() || null,
      invoiceNumber: String(body.invoiceNumber || body.invoice_number || "").trim() || null,
      invoiceDate,
      tax: body.tax !== undefined ? Number(body.tax) : body.tax_amount !== undefined ? Number(body.tax_amount) : null,
      total: body.total !== undefined ? Number(body.total) : body.total_amount !== undefined ? Number(body.total_amount) : null,
      lines,
      invoice_summary: typeof body.invoice_summary === "object" && body.invoice_summary ? body.invoice_summary as Record<string, unknown> : null,
      ocr_payload: typeof body.ocr_payload === "object" && body.ocr_payload ? body.ocr_payload as Record<string, unknown> : null,
    },
  };
}
