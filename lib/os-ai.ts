export type InvoiceOCRResult = {
  media_id: string;
  model?: string;
  provider?: string;
  status: "manual_fallback" | "extracted" | "failed";
  invoice_number?: string | null;
  invoice_date?: string | null;
  supplier_guess?: string | null;
  gstin_supplier?: string | null;
  gstin_buyer?: string | null;
  hsn_summary?: Record<string, unknown>;
  subtotal?: number | null;
  tax_total?: number | null;
  total?: number | null;
  line_items?: Array<Record<string, unknown>>;
  confidence?: number;
  review_required: boolean;
  notes?: string;
  error?: string;
};

export async function extractInvoiceFields(mediaId: string, mediaUrl?: string | null, notes?: string | null): Promise<InvoiceOCRResult> {
  const response = await fetch("/api/ocr/invoice", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mediaId, mediaUrl, notes }),
  });

  if (!response.ok) {
    return {
      media_id: mediaId,
      status: "failed",
      confidence: 0,
      review_required: true,
      error: "OCR assist failed. Manual review mode is still available.",
    };
  }

  return response.json();
}
export async function suggestProductAttributes(productId: string) { return { productId, suggestions: [], empty_ok: true }; }
export async function summarizeBoard(boardId: string) { return { boardId, summary: "Board summary uses the current message thread. AI can enrich it when enabled." }; }
export async function findSimilarProducts(productId: string) { return { productId, similar_product_ids: [] }; }
export async function detectDuplicateProduct(productId: string) { return { productId, duplicate_product_ids: [], empty_ok: true }; }
