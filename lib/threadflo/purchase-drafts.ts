import { parseDraft } from "./durable-visual";

export function purchaseDraftId(value: string | null) {
  return value &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      value,
    )
    ? value
    : null;
}
export function newPurchaseHref(
  source: "photo" | "pdf" | "document" | "manual",
) {
  return `/purchase/purchase-entry?source=${source}&draft=${crypto.randomUUID()}`;
}
export function savedPurchases(storage: Storage, baseKey: string) {
  const found: {
    key: string;
    label: string;
    savedAt: number;
    href: string;
    doc: NonNullable<ReturnType<typeof parseDraft>>["doc"];
  }[] = [];
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (!key || !(key === baseKey || key.startsWith(baseKey + ":"))) continue;
    const draft = parseDraft(storage.getItem(key));
    if (
      !draft ||
      draft.doc.confirmed ||
      draft.doc.h.purchase_stage === "received" ||
      draft.doc.h.purchase_stage === "posted"
    )
      continue;
    const id =
      key === baseKey ? null : purchaseDraftId(key.slice(baseKey.length + 1));
    if (key !== baseKey && !id) continue;
    found.push({
      doc: draft.doc,
      key,
      label: String(
        draft.doc.h.bill_no ||
          draft.doc.h.supplier_name ||
          "Unfinished purchase",
      ),
      savedAt: draft.savedAt,
      href: `/purchase/purchase-entry${id ? `?draft=${id}` : ""}`,
    });
  }
  return found.sort((a, b) => b.savedAt - a.savedAt);
}
