import type { VoucherDocument } from "./voucher-config";
export type PurchaseRecord = {
  id: string;
  key?: string;
  doc: VoucherDocument;
  stage: "draft" | "received" | "posted";
  savedAt: number;
  href: string;
  local?: boolean;
  itemCount?: number;
};
export function mergePurchaseRecords(
  local: PurchaseRecord[],
  remote: PurchaseRecord[],
  discarded: string[],
) {
  const hidden = new Set(discarded),
    records = new Map<string, PurchaseRecord>();
  for (const r of [...local, ...remote]) {
    if (hidden.has(r.id)) continue;
    const old = records.get(r.id);
    if (
      !old ||
      r.stage !== "draft" ||
      (old.stage === "draft" && r.savedAt >= old.savedAt)
    )
      records.set(r.id, r);
  }
  return Array.from(records.values()).sort((a, b) => b.savedAt - a.savedAt);
}
