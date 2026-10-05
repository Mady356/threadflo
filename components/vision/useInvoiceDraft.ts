"use client";
import { useEffect, useState } from "react";
import { useAuth } from "@/lib/auth";
import type { InvoiceDraft } from "./InvoicePurchase";
import { visionRequest, type UploadedDocument } from "@/lib/vision/client";
import type { Invoice } from "@/lib/vision/contracts";

/** Retain opaque recovery references, not invoice contents, in session storage. */
export function useInvoiceDraft() {
  const { user } = useAuth();
  const key = user ? `satva:invoice-job:${user.businessId}:${user.id}` : null;
  const [draft, setDraft] = useState<InvoiceDraft>({});
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    let next: InvoiceDraft = {};
    if (key) {
      try {
        const stored = JSON.parse(sessionStorage.getItem(key) || "null");
        if (stored && ((typeof stored.ingestionId === "string" && /^[0-9a-f-]{36}$/i.test(stored.ingestionId)) || (typeof stored.extractionId === "string" && /^[0-9a-f-]{36}$/i.test(stored.extractionId)) || (typeof stored.draftId === "string" && /^[0-9a-f-]{36}$/i.test(stored.draftId)))) next = stored;
      } catch { /* No recovery reference; retain manual entry availability. */ }
    }
    setDraft({ ...next, restoring: Boolean(next.draftId) }); setLoadedKey(key);
    if (next.draftId) {
      void visionRequest<{ draft: { id: string; revision: number; invoice_json: Invoice; links_json: Record<number, string>; supplier_id: string; extraction_id: string; status: string }; document?: UploadedDocument }>(`/api/invoices/drafts?id=${next.draftId}`).then(({ draft: row, document }) => {
        if (!cancelled) setDraft({ draftId: row.id, revision: row.revision, invoice: row.invoice_json, links: row.links_json, supplierId: row.supplier_id, extractionId: row.extraction_id, document, source: "invoice_upload", savedId: row.status === "posted" ? "posted" : undefined });
      }).catch(() => { if (!cancelled) setDraft(next); /* Reopen via Saved drafts; never replace corrections with OCR. */ });
    }
    return () => { cancelled = true; };
  }, [key]);
  useEffect(() => {
    if (!key || key !== loadedKey) return;
    try {
      if (draft.savedId || (!draft.ingestionId&&!draft.extractionId && !draft.draftId)) sessionStorage.removeItem(key);
      else sessionStorage.setItem(key, JSON.stringify(draft.draftId ? { draftId: draft.draftId } : { ingestionId:draft.ingestionId,ingestionScope:draft.ingestionScope,uploadStatus:draft.uploadStatus,extractionId: draft.extractionId, document: draft.document, source: draft.source }));
    } catch { /* Storage-disabled browsers still support the current in-memory flow. */ }
  }, [key, loadedKey, draft]);
  return [draft, setDraft] as const;
}
