"use client";
import { useEffect, useState } from "react";
import { useAuth } from "@/lib/auth";
import type { InvoiceDraft } from "./InvoicePurchase";

/** Retain opaque recovery references, not invoice contents, in session storage. */
export function useInvoiceDraft() {
  const { user } = useAuth();
  const key = user ? `satva:invoice-job:${user.businessId}:${user.id}` : null;
  const [draft, setDraft] = useState<InvoiceDraft>({});
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  useEffect(() => {
    let next: InvoiceDraft = {};
    if (key) {
      try {
        const stored = JSON.parse(sessionStorage.getItem(key) || "null");
        if (stored && typeof stored.extractionId === "string" && /^[0-9a-f-]{36}$/i.test(stored.extractionId)) next = stored;
      } catch { /* No recovery reference; retain manual entry availability. */ }
    }
    setDraft(next); setLoadedKey(key);
  }, [key]);
  useEffect(() => {
    if (!key || key !== loadedKey) return;
    try {
      if (draft.savedId || !draft.extractionId) sessionStorage.removeItem(key);
      else sessionStorage.setItem(key, JSON.stringify({ extractionId: draft.extractionId, document: draft.document, source: draft.source }));
    } catch { /* Storage-disabled browsers still support the current in-memory flow. */ }
  }, [key, loadedKey, draft]);
  return [draft, setDraft] as const;
}
