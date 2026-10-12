import { AuthError } from "./auth";
import type { OperationalActor } from "./operational/authz";
import { checked, db, scope, uuid } from "./intelligence-workspace";
import { intelligenceLocalDB } from "./intelligence-database";
import { allRows } from "./intelligence-reports";
import { purchaseTotals } from "@/lib/intelligence/workspace";
import {
  DOCUMENT_STATE_LABELS,
  compareDocumentWithPurchase,
  documentAnswer,
  documentState,
  type DocumentQuestion,
} from "@/lib/intelligence/documents";
import type { Invoice } from "@/lib/vision/contracts";

/**
 * Private documents in Ask. Access requires the uploader, the current business
 * and purchase access in the branch. Extracted text is untrusted data: it is
 * never sent to the planner and never grants a permission or an approval.
 */
export async function intelligenceDocument(actor: OperationalActor, entity: string, id: string) {
  await scope(actor, entity, "purchase");
  const doc = (checked as (r: unknown) => any)(
    await db()
      .from("vision_documents")
      .select("id,kind,files,page_count,uploaded_by,persistence_status,created_at")
      .eq("id", uuid(id))
      .eq("business_id", actor.businessId)
      .eq("uploaded_by", actor.userId)
      .maybeSingle(),
  );
  if (!doc) throw new AuthError("File not found", 404);
  const extraction = (checked as (r: unknown) => any[])(
    await db()
      .from("document_extractions")
      .select("id,status,normalized_extraction_json,review_issues_json,overall_confidence,error,created_at,completed_at")
      .eq("business_id", actor.businessId)
      .eq("document_id", doc.id)
      .order("created_at", { ascending: false })
      .limit(1),
  )[0] || null;
  const durable = !doc.persistence_status || doc.persistence_status === "ready";
  const state = durable ? documentState(extraction) : ("uploaded" as const);
  return { doc, extraction, state, durable };
}
export function documentDetail(kind: string, state: ReturnType<typeof documentState>, error?: string | null) {
  if (kind !== "purchase_invoice") return "Stored photo. Not read automatically; no business record was created.";
  return {
    uploaded: "Stored source only. Not read yet; no business record was created.",
    queued: "Waiting to be read. Nothing has been accepted into a record.",
    processing: "Being read now. Nothing has been accepted into a record.",
    extracted: "Values extracted. They are unverified until a person reviews them; no record was changed.",
    needs_review: "Values extracted with review flags. Check them against the original; no record was changed.",
    failed: error || "This document could not be read. The original is still available.",
  }[state];
}
const label = (doc: any) => String(doc.files?.[0]?.name || "Attached document").slice(0, 160);
export async function documentRecord(actor: OperationalActor, entity: string, id: string) {
  const { doc, extraction, state } = await intelligenceDocument(actor, entity, id);
  return {
    id: doc.id,
    kind: "file" as const,
    label: label(doc),
    href: `/api/vision/documents/${doc.id}?page=0`,
    detail: `${DOCUMENT_STATE_LABELS[state]} · ${documentDetail(doc.kind, state, extraction?.error)}`,
    state,
    documentKind: doc.kind,
  };
}
/** Deterministic answer about one analysed document, optionally compared with one purchase. */
export async function answerDocument(
  actor: OperationalActor,
  entity: string,
  id: string,
  question: DocumentQuestion,
  recordSearch = "",
) {
  const { doc, extraction, state } = await intelligenceDocument(actor, entity, id);
  const source = { id: doc.id, label: label(doc), href: `/api/vision/documents/${doc.id}?page=0`, state, stateLabel: DOCUMENT_STATE_LABELS[state] };
  if (doc.kind !== "purchase_invoice")
    return { text: "This upload is stored as a product photo. It is not read automatically, so I can’t answer questions about its contents. Open the original to view it.", document: source };
  if (state !== "extracted" && state !== "needs_review")
    return {
      text:
        state === "failed"
          ? `This document could not be read (${extraction?.error || "extraction failed"}). I have not used any values from it. The original is still available.`
          : state === "uploaded"
            ? "This document is stored but has not been read yet, so I can’t answer from it. Use “Read this document” to queue it; nothing will be accepted into a record."
            : "This document is still being read. Check status in a moment; I won’t answer from a partial result.",
      document: source,
    };
  const invoice = extraction.normalized_extraction_json as Invoice;
  const issues = Array.isArray(extraction.review_issues_json) ? extraction.review_issues_json : [];
  const evidence = { ...source, extractionId: extraction.id, completedAt: extraction.completed_at, confidence: extraction.overall_confidence, reviewIssues: issues.length };
  if (question !== "compare") return { ...documentAnswer(question, invoice, issues), document: evidence };
  await scope(actor, entity, "purchase");
  const receipts = await allRows(() =>
    db()
      .from("purchase_invoice_receipts")
      .select("purchase_id,document,stage")
      .eq("business_id", actor.businessId)
      .eq("document->h->>company_entity_id", entity)
      .order("purchase_id"),
  );
  const term = recordSearch.trim().toLowerCase();
  const number = String(invoice.invoice?.invoice_number || "").trim().toLowerCase();
  const matches = receipts.filter((r) =>
    term
      ? [r.document.h.vchr, r.document.h.bill_no].some((v) => String(v || "").trim().toLowerCase() === term)
      : !!number && String(r.document.h.bill_no || "").trim().toLowerCase() === number,
  );
  if (matches.length !== 1)
    return {
      text: matches.length
        ? "More than one recorded purchase matches. Which one should I compare with? Nothing will be changed."
        : number || term
          ? `No recorded purchase in this branch has ${term ? `reference “${recordSearch}”` : `supplier invoice number ${invoice.invoice?.invoice_number}`}. Name the purchase reference to compare with.`
          : "The document’s invoice number could not be read, so I can’t find the purchase automatically. Name the purchase reference to compare with.",
      document: evidence,
      choices: matches.slice(0, 8).map((m) => ({
        label: String(m.document.h.vchr || m.purchase_id),
        question: `Does this invoice match purchase ${m.document.h.vchr || m.purchase_id}?`,
      })),
    };
  const purchase = matches[0];
  const h = purchase.document.h;
  const rows = compareDocumentWithPurchase(invoice, {
    billNo: String(h.bill_no || ""),
    date: String(h.date || ""),
    supplier: String(h.supplier_name || ""),
    delivery: Number(h.freight || 0),
    total: purchaseTotals(purchase.document).total,
  });
  const differs = rows.filter((r) => r.status === "differs");
  return {
    text: differs.length
      ? `${differs.length} field${differs.length === 1 ? " differs" : "s differ"} between the extracted document and the recorded purchase (${differs.map((d) => d.field).join(", ")}). Nothing was changed; review the original before correcting the purchase.`
      : "The compared fields agree within ₹0.50, apart from any marked missing. Extracted values remain unverified.",
    document: evidence,
    comparison: { rows, purchase: { id: purchase.purchase_id, label: String(h.vchr || purchase.purchase_id), href: `/r/${purchase.purchase_id}`, stage: purchase.stage } },
    records: [{ id: purchase.purchase_id, kind: "purchase", label: String(h.vchr || purchase.purchase_id), href: `/r/${purchase.purchase_id}`, detail: `${purchase.stage} · recorded purchase (confirmed record)`, amount: purchaseTotals(purchase.document).total }],
  };
}
/** Queue the existing extraction pipeline for an uploaded invoice. Explicit user action only. */
export async function analyseDocument(actor: OperationalActor, entity: string, id: string) {
  const { doc, state, durable } = await intelligenceDocument(actor, entity, id);
  if (!durable) throw new AuthError("Finishing secure upload. Try again in a moment.", 409);
  if (doc.kind !== "purchase_invoice") throw new AuthError("Only invoices and bills can be read. Product photos are stored as sources.", 400);
  if (state !== "uploaded" && state !== "failed") return documentRecord(actor, entity, id);
  if (intelligenceLocalDB())
    throw new AuthError("Document reading is not available in the isolated local environment. The original remains attached.", 503);
  const { createSupabaseAdminClient } = await import("@/lib/supabase/admin");
  const { queueExtraction, runExtraction } = await import("./vision-jobs");
  const { after } = await import("next/server");
  const ctx = { db: createSupabaseAdminClient(), businessId: actor.businessId, userId: actor.userId };
  try {
    const job = await queueExtraction(ctx, doc.id);
    if (job.status === "queued") after(() => runExtraction(ctx, job.id));
  } catch (e) {
    throw new AuthError(e instanceof Error ? e.message : "Document reading is unavailable.", 503);
  }
  return documentRecord(actor, entity, id);
}
