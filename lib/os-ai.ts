export type OCRKind = "invoice" | "product_photo" | "document";

export type InvoiceOCRResult = {
  media_id: string;
  request_id?: string;
  model?: string;
  provider?: string;
  status: "manual_fallback" | "extracted" | "failed" | "not_configured" | "invalid_file";
  kind?: string;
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
  hsn_summary?: Record<string, unknown>;
  subtotal?: number | null;
  taxable_total?: number | null;
  tax_total?: number | null;
  igst_total?: number | null;
  cgst_total?: number | null;
  sgst_total?: number | null;
  round_off?: number | null;
  total?: number | null;
  amount_in_words?: string | null;
  freight_amount?: number | null;
  freight_label?: string | null;
  bank_details?: {
    account_name?: string | null;
    bank_name?: string | null;
    branch?: string | null;
    account_number?: string | null;
    ifsc?: string | null;
  } | null;
  terms?: string | null;
  line_items?: Array<Record<string, unknown>>;
  all_lines?: Array<Record<string, unknown>>;
  structured_invoice?: Record<string, unknown>;
  summary?: Record<string, unknown>;
  product_attributes?: Record<string, unknown>;
  extracted_text?: string | null;
  fields?: Record<string, unknown>;
  confidence?: number;
  monthly_usage_count?: number;
  review_required: boolean;
  notes?: string;
  error?: string;
};

export type OCRStatusResult = {
  configured: boolean;
  provider: string;
  providers_detected?: Record<string, boolean>;
  monthly_usage_count?: number;
  message?: string;
};

export type OCRRequestOptions = {
  businessGroupId?: string | null;
  actorUserId?: string | null;
  fileName?: string | null;
  mimeType?: string | null;
  fileSize?: number | null;
  file?: File | null;
};

export async function getOCRStatus(businessGroupId?: string | null): Promise<OCRStatusResult> {
  const url = businessGroupId ? `/api/ocr/status?businessGroupId=${encodeURIComponent(businessGroupId)}` : "/api/ocr/status";
  const response = await fetch(url);
  if (!response.ok) return { configured: false, provider: "none", message: "OCR status unavailable." };
  return response.json();
}

/** Universal OCR client — accepts File upload, data URL, or stored /uploads path. */
export async function runOCRAssist(
  kind: OCRKind,
  mediaId: string,
  mediaUrl?: string | null,
  notes?: string | null,
  options: OCRRequestOptions = {},
): Promise<InvoiceOCRResult> {
  const fallback = (status: InvoiceOCRResult["status"], error: string): InvoiceOCRResult => ({
    media_id: mediaId,
    status,
    kind,
    confidence: 0,
    review_required: true,
    error,
  });

  const readEndpoint = kind === "invoice" ? "/api/invoices/read" : "/api/ocr";

  try {
    if (options.file) {
      const form = new FormData();
      if (kind !== "invoice") form.append("kind", kind);
      form.append("file", options.file);
      form.append("mediaId", mediaId);
      if (notes) form.append("notes", notes);
      if (options.businessGroupId) form.append("businessGroupId", options.businessGroupId);
      if (options.actorUserId) form.append("actorUserId", options.actorUserId);
      const response = await fetch(readEndpoint, { method: "POST", body: form });
      if (!response.ok) {
        try {
          const body = await response.json();
          const error = body.error
            || (response.status === 503
              ? "Invoice AI reader is not configured. You can still enter invoice manually."
              : "Could not read invoice. You can still enter the invoice manually.");
          return { ...body, media_id: mediaId, kind, review_required: true, error };
        } catch {
          return fallback(
            response.status === 503 ? "not_configured" : "failed",
            response.status === 503
              ? "Invoice AI reader is not configured. You can still enter invoice manually."
              : "Could not read invoice. You can still enter the invoice manually.",
          );
        }
      }
      return response.json();
    }

    const response = await fetch(readEndpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind,
        mediaId,
        mediaUrl,
        notes,
        businessGroupId: options.businessGroupId,
        actorUserId: options.actorUserId,
        fileName: options.fileName,
        mimeType: options.mimeType,
        fileSize: options.fileSize,
      }),
    });

    if (!response.ok) {
      try {
        const body = await response.json();
        const error = body.error
          || (response.status === 503
            ? "Invoice AI reader is not configured. You can still enter invoice manually."
            : "Could not read invoice. You can still enter the invoice manually.");
        return { ...body, media_id: mediaId, kind, review_required: body.review_required ?? true, error };
      } catch {
        return fallback(
          response.status === 503 ? "not_configured" : "failed",
          response.status === 503
            ? "Invoice AI reader is not configured. You can still enter invoice manually."
            : "Could not read invoice. You can still enter the invoice manually.",
        );
      }
    }

    return response.json();
  } catch (error) {
    return fallback("failed", error instanceof Error ? error.message : "Could not read invoice. You can still enter the invoice manually.");
  }
}

export async function extractInvoiceFields(mediaId: string, mediaUrl?: string | null, notes?: string | null, options: OCRRequestOptions = {}) {
  return runOCRAssist("invoice", mediaId, mediaUrl, notes, options);
}

export async function extractProductPhotoFields(mediaId: string, mediaUrl?: string | null, notes?: string | null, options: OCRRequestOptions = {}) {
  return runOCRAssist("product_photo", mediaId, mediaUrl, notes, options);
}

export async function extractDocumentFields(mediaId: string, mediaUrl?: string | null, notes?: string | null, options: OCRRequestOptions = {}) {
  return runOCRAssist("document", mediaId, mediaUrl, notes, options);
}

export async function suggestProductAttributes(productId: string) { return { productId, suggestions: [], empty_ok: true }; }
export async function summarizeBoard(boardId: string) { return { boardId, summary: "Board summary uses the current message thread. AI can enrich it when enabled." }; }
export async function findSimilarProducts(productId: string) { return { productId, similar_product_ids: [] }; }
export async function detectDuplicateProduct(productId: string) { return { productId, duplicate_product_ids: [], empty_ok: true }; }
