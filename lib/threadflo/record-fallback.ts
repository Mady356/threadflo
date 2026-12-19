"use client";
import { useEffect, useMemo, useState } from "react";
import type { TemporaryLocalData } from "@/services/data/temporaryLocalDataStore";
import { deriveCatalogue } from "@/lib/operational/derive-catalogue";
import type { Store } from "@/lib/threadflo/data";

/**
 * The device snapshot holds the business's most recent records only. A record
 * link (/r/<id>) to an older purchase, sale, job slip, return or transfer is
 * read from the server as a bounded slice and laid over the device's store, so
 * the record renders through the same code as a recent one.
 */
const COLLECTIONS = [
  "products", "inventoryUnits", "movements", "purchases", "purchaseLines", "saleEntries", "saleLines",
  "jobs", "jobIssueSlips", "jobReceiveRecords", "purchaseReturns", "salesReturns", "parties",
  "locations", "accounting", "media", "itemMasters",
] as const;

export function overlayStore(s: Store, extra: TemporaryLocalData | null): Store {
  if (!extra) return s;
  const catalogue = extra.products
    ? deriveCatalogue({
        businessId: s.businessGroup?.id || "",
        products: extra.products,
        purchases: extra.purchases,
        purchaseLines: extra.purchaseLines,
        inventoryUnits: extra.inventoryUnits,
        parties: extra.parties,
      })
    : null;
  const slice: Record<string, unknown[] | undefined> = {
    ...(extra as unknown as Record<string, unknown[]>),
    ...(catalogue ? { products: catalogue.products, itemMasters: catalogue.itemMasters, purchaseLines: catalogue.purchaseLines } : {}),
  };
  const merged: Record<string, unknown> = { ...s };
  for (const key of COLLECTIONS) {
    const add = slice[key];
    const have = (s as unknown as Record<string, unknown[]>)[key] || [];
    if (!Array.isArray(add) || !add.length) continue;
    const ids = new Set(have.map((row) => (row as { id?: string }).id));
    merged[key] = [...have, ...add.filter((row) => !ids.has((row as { id?: string }).id))];
  }
  return merged as unknown as Store;
}

export type RecordFallback = { store: Store; state: "idle" | "loading" | "missing" | "error"; retry: () => void };

/** `found` is whether the device store already has the record. */
export function useRecordFallback(s: Store & { operationalHydrated?: boolean }, recordId: string | undefined, found: boolean): RecordFallback {
  const [extra, setExtra] = useState<TemporaryLocalData | null>(null);
  const [state, setState] = useState<RecordFallback["state"]>("idle");
  const [attempt, setAttempt] = useState(0);
  const need = Boolean(recordId && s.operationalHydrated && !found && !extra);
  useEffect(() => {
    if (!need || !recordId) return;
    const controller = new AbortController();
    setState("loading");
    fetch(`/api/operational/record?id=${encodeURIComponent(recordId)}`, { cache: "no-store", credentials: "include", signal: controller.signal })
      .then(async (response) => {
        if (response.status === 404 || response.status === 400) return setState("missing");
        const body = await response.json().catch(() => ({}));
        if (!response.ok || !body.data) throw Error("unavailable");
        setExtra(body.data as TemporaryLocalData);
        setState("idle");
      })
      .catch(() => {
        if (!controller.signal.aborted) setState("error");
      });
    return () => controller.abort();
  }, [need, recordId, attempt]);
  const store = useMemo(() => overlayStore(s, extra), [s, extra]);
  return { store, state, retry: () => setAttempt((n) => n + 1) };
}
