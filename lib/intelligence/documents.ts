import type { Invoice } from "@/lib/vision/contracts";

/**
 * Document understanding inside Ask reuses the existing private document store
 * (vision_documents) and extraction jobs (document_extractions). These helpers
 * only interpret a stored extraction; they never accept values into a record.
 */
export type DocumentState =
  | "uploaded"
  | "queued"
  | "processing"
  | "extracted"
  | "needs_review"
  | "failed";
export const DOCUMENT_STATE_LABELS: Record<DocumentState, string> = {
  uploaded: "Uploaded · not analysed",
  queued: "Queued for reading",
  processing: "Reading document",
  extracted: "Read · values extracted",
  needs_review: "Read · needs review",
  failed: "Could not be read",
};
export function documentState(extraction: { status: string } | null | undefined): DocumentState {
  if (!extraction) return "uploaded";
  return extraction.status === "ready"
    ? "extracted"
    : (["queued", "processing", "needs_review", "failed"].includes(extraction.status)
        ? extraction.status
        : "uploaded") as DocumentState;
}
export type DocumentQuestion = "delivery" | "total" | "unreadable" | "compare" | "summary";
export type DocumentField = {
  label: string;
  value: string | number | null;
  page: number | null;
  note: string;
};
const LOW_CONFIDENCE = 0.6;

/** Fields that the extraction could not read or flagged. Never guesses a value. */
export function unreadableFields(invoice: Invoice, issues: { field?: string; message?: string }[] = []) {
  const out: { label: string; reason: string }[] = [];
  const nulls: [string, unknown][] = [
    ["Supplier name", invoice.supplier?.name],
    ["Supplier GSTIN", invoice.supplier?.gstin],
    ["Invoice number", invoice.invoice?.invoice_number],
    ["Invoice date", invoice.invoice?.invoice_date],
    ["Grand total", invoice.totals?.grand_total],
    ["Tax total", invoice.totals?.tax],
  ];
  for (const [label, value] of nulls) if (value === null || value === undefined) out.push({ label, reason: "Not readable or absent" });
  (invoice.items || []).forEach((item, i) => {
    if (item.line_amount === null || item.quantity === null || item.rate === null)
      out.push({ label: `Item ${i + 1}${item.page_number ? ` (page ${item.page_number})` : ""}`, reason: "Quantity, rate or amount unreadable" });
  });
  (invoice.charges || []).forEach((c, i) => {
    if (c.amount === null) out.push({ label: `${c.description || c.kind} charge ${i + 1}`, reason: "Amount unreadable" });
  });
  const confidence = invoice.confidence || ({} as Invoice["confidence"]);
  for (const [key, label] of [["supplier", "Supplier"], ["invoice_number", "Invoice number"], ["invoice_date", "Invoice date"], ["items", "Items"], ["totals", "Totals"]] as const)
    if (typeof confidence[key] === "number" && confidence[key] < LOW_CONFIDENCE)
      out.push({ label, reason: `Low extraction confidence (${Math.round(confidence[key] * 100)}%)` });
  for (const q of invoice.quality_issues || []) out.push({ label: "Document quality", reason: q.replaceAll("_", " ") });
  for (const issue of issues.slice(0, 20)) if (issue?.message) out.push({ label: issue.field || "Review", reason: issue.message });
  return out;
}

/** Deterministic answer from a stored extraction. All values are labelled as extracted, not confirmed. */
export function documentAnswer(question: DocumentQuestion, invoice: Invoice, issues: { field?: string; message?: string }[] = []) {
  const fields: DocumentField[] = [];
  if (question === "delivery") {
    const freight = (invoice.charges || []).filter((c) => c.kind === "freight");
    if (!invoice.charges)
      return { text: "This extraction predates charge reading, so delivery charges were not captured. Open the original document to check.", fields };
    if (!freight.length)
      return { text: "No delivery or freight charge was extracted from this document. An empty result can mean none was printed or it was missed; check the original.", fields };
    for (const c of freight)
      fields.push({
        label: c.description || "Delivery / freight",
        value: c.amount,
        page: c.page_number,
        note: c.amount === null ? "Amount unreadable" : `Extracted${c.gst_percent !== null ? ` · GST ${c.gst_percent}%` : ""}${c.tax_amount !== null ? ` · tax ${c.tax_amount}` : ""}`,
      });
    return {
      text: freight.length === 1 && freight[0].amount !== null
        ? `The extracted delivery charge is ${freight[0].amount}${freight[0].page_number ? ` (page ${freight[0].page_number})` : " (page not recorded)"}. This is the extraction’s reading, not a confirmed value.`
        : `${freight.length} delivery/freight lines were extracted. Check each against the original.`,
      fields,
    };
  }
  if (question === "unreadable") {
    const rows = unreadableFields(invoice, issues);
    return {
      text: rows.length ? `${rows.length} field${rows.length === 1 ? "" : "s"} could not be read reliably.` : "The extraction did not flag unreadable fields. Values are still unverified until reviewed.",
      fields: rows.map((r) => ({ label: r.label, value: null, page: null, note: r.reason })),
    };
  }
  fields.push(
    { label: "Supplier", value: invoice.supplier?.name ?? null, page: null, note: "Extracted" },
    { label: "Invoice number", value: invoice.invoice?.invoice_number ?? null, page: null, note: "Extracted" },
    { label: "Invoice date", value: invoice.invoice?.invoice_date ?? null, page: null, note: "Extracted" },
    { label: "Grand total", value: invoice.totals?.grand_total ?? null, page: null, note: "Extracted · page not recorded" },
  );
  return {
    text: question === "total"
      ? invoice.totals?.grand_total === null || invoice.totals?.grand_total === undefined
        ? "The grand total could not be read from this document."
        : `The extracted grand total is ${invoice.totals.grand_total}. This is the extraction’s reading, not a confirmed value.`
      : "Summary of values extracted from this document. None of them has been accepted into a record.",
    fields,
  };
}

export type ComparisonRow = {
  field: string;
  document: string | number | null;
  record: string | number | null;
  status: "match" | "differs" | "missing";
};
const same = (a: unknown, b: unknown) =>
  typeof a === "number" || typeof b === "number"
    ? Math.abs(Number(a) - Number(b)) <= 0.5
    : String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
/** Side-by-side comparison. Differences are reported; nothing is overwritten. */
export function compareDocumentWithPurchase(
  invoice: Invoice,
  purchase: { billNo: string; date: string; supplier: string; delivery: number; total: number },
): ComparisonRow[] {
  const freight = (invoice.charges || []).filter((c) => c.kind === "freight");
  const extractedFreight = freight.length && freight.every((c) => c.amount !== null)
    ? Math.round(freight.reduce((n, c) => n + (c.amount || 0), 0) * 100) / 100
    : null;
  const pairs: [string, string | number | null | undefined, string | number][] = [
    ["Invoice number", invoice.invoice?.invoice_number, purchase.billNo],
    ["Invoice date", invoice.invoice?.invoice_date, purchase.date],
    ["Supplier", invoice.supplier?.name, purchase.supplier],
    ["Delivery charge", invoice.charges ? (freight.length ? extractedFreight : 0) : null, purchase.delivery],
    ["Total", invoice.totals?.grand_total, purchase.total],
  ];
  return pairs.map(([field, document, record]) => ({
    field,
    document: document ?? null,
    record: record === "" ? null : record,
    status:
      document === null || document === undefined || record === "" || record === null
        ? "missing"
        : same(document, record)
          ? "match"
          : "differs",
  }));
}
