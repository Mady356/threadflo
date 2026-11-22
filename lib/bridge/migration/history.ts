import { createHash } from "node:crypto";
import { scalarText } from "../erp/xml";
import type { ShopDataset, ShopRecord } from "../erp/tally-shop";

export type HistoryKind =
  | "master"
  | "invoice"
  | "purchase"
  | "sales_order"
  | "purchase_order"
  | "job_work"
  | "stock_movement"
  | "receipt"
  | "payment"
  | "credit"
  | "journal"
  | "unknown";
export type HistoryRecord = {
  dataset: string;
  nativeType: string;
  sourceId: string;
  version: string;
  name: string;
  kind: HistoryKind;
  date: string | null;
  created: string | null;
  identityQuality: "native" | "composite";
  cancelled: boolean;
  links: { field: string; value: string }[];
  unavailable: string[];
  payload: Record<string, unknown>;
  payloadHash?: string;
  origin?: "threadflo_verified";
};
/** Canonical JSON fingerprint: provider property ordering isn't a source edit. */
export function evidenceHash(value: unknown): string {
  const stable = (v: unknown): unknown =>
    Array.isArray(v)
      ? v.map(stable)
      : v && typeof v === "object"
        ? Object.fromEntries(
            Object.entries(v)
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([k, x]) => [k, stable(x)]),
          )
        : v;
  return createHash("sha256")
    .update(JSON.stringify(stable(value)))
    .digest("hex");
}
const text = (v: unknown) => scalarText(v) || "";
const date = (v: unknown) =>
  /^\d{8}$/.test(text(v))
    ? text(v).replace(/^(....)(..)(..)$/, "$1-$2-$3")
    : /^\d{4}-\d{2}-\d{2}$/.test(text(v))
      ? text(v)
      : null;
const types: Record<string, HistoryKind> = {
  Sales: "invoice",
  Purchase: "purchase",
  "Sales Order": "sales_order",
  "Purchase Order": "purchase_order",
  "Job Work Out Order": "job_work",
  "Job Work In Order": "job_work",
  "Material Out": "stock_movement",
  "Material In": "stock_movement",
  "Stock Journal": "stock_movement",
  "Manufacturing Journal": "stock_movement",
  "Physical Stock": "stock_movement",
  "Delivery Note": "stock_movement",
  "Receipt Note": "stock_movement",
  Receipt: "receipt",
  Payment: "payment",
  "Credit Note": "credit",
  "Debit Note": "credit",
  Journal: "journal",
  Contra: "journal",
};
/** Actual source references only. A printed order number is evidence, not a resolved FK. */
export function sourceLinks(payload: Record<string, unknown>) {
  const found: { field: string; value: string }[] = [];
  const visit = (v: unknown, path: string, depth: number) => {
    if (depth > 64) throw Error("Source nesting exceeds the supported limit");
    if (Array.isArray(v)) {
      v.forEach((x, i) => visit(x, `${path}[${i}]`, depth + 1));
      return;
    }
    if (!v || typeof v !== "object") return;
    for (const [k, x] of Object.entries(v)) {
      const field = path ? `${path}.${k}` : k;
      if (
        /^(ORDERNO|ORDERNAME|ORDERID|ORDERGUID|JOBNAME|JOBORDERNAME|JOBORDERGUID|REFERENCE|REFERENCEID|REFERENCEGUID|VOUCHERKEY|BILL.*ID|invoice_id|bill_id|salesorder_id|purchaseorder_id|invoice_item_id|salesorder_item_id)$/.test(
          k,
        ) &&
        text(x)
      )
        found.push({ field, value: text(x) });
      visit(x, field, depth + 1);
    }
  };
  visit(payload, "", 0);
  return found;
}
export function tallyHistory(
  dataset: ShopDataset,
  row: ShopRecord,
  voucherTypes = new Map<string, string>(),
): HistoryRecord {
  const p = row.data,
    nativeType =
      dataset === "vouchers"
        ? text(p.VOUCHERTYPENAME) || text(p["@_VCHTYPE"]) || "Unknown Voucher"
        : dataset;
  let parent = nativeType;
  const seen = new Set<string>();
  while (!types[parent] && voucherTypes.has(parent) && !seen.has(parent)) {
    seen.add(parent);
    parent = voucherTypes.get(parent)!;
  }
  const nativeId =
    text(p.GUID) || (row.masterId > 0 ? String(row.masterId) : "");
  if (dataset === "vouchers" && !nativeId)
    throw Error(
      "Historical vouchers require a native GUID or MasterID; a number is not identity",
    );
  return {
    dataset,
    nativeType,
    sourceId: row.sourceId,
    version: row.version,
    name: row.name,
    kind: dataset === "vouchers" ? types[parent] || "unknown" : "master",
    date: date(p.DATE ?? p.BILLDATE),
    created: null, // ALTERID is a version, not a creation timestamp.
    identityQuality: nativeId ? "native" : "composite",
    cancelled: text(p.ISCANCELLED) === "Yes",
    links: sourceLinks(p),
    unavailable: [
      ...(dataset === "vouchers" && !types[parent]
        ? ["voucher_semantics"]
        : []),
      ...(dataset === "items" ? ["item_classification"] : []),
    ],
    payload: p,
  };
}
export type Change =
  | "unchanged"
  | "new_history"
  | "rename"
  | "accounting_change"
  | "external_payment"
  | "cancelled"
  | "post_cutover_operation"
  | "new_backdated"
  | "stock_drift"
  | "threadflo_echo";
/** Observation/origin determines post-cutover activity; a backdated date cannot hide it. */
export function classifyChange(
  prior: HistoryRecord | null,
  next: HistoryRecord,
  cutover: string | null,
): Change {
  if (prior && evidenceHash(prior) === evidenceHash(next)) return "unchanged";
  if (next.cancelled) return "cancelled";
  if (next.origin === "threadflo_verified") return "threadflo_echo";
  if (prior) {
    const withoutName = (r: HistoryRecord) => ({
      ...r,
      name: "",
      version: "",
      payload: Object.fromEntries(
        Object.entries(r.payload).filter(
          ([k]) => !["NAME", "@_NAME", "ALTERID"].includes(k),
        ),
      ),
    });
    if (evidenceHash(withoutName(prior)) === evidenceHash(withoutName(next)))
      return "rename";
    return ["items", "batches", "godowns"].includes(next.dataset)
      ? "stock_drift"
      : "accounting_change";
  }
  if (!cutover) return "new_history";
  if (
    next.kind === "credit" &&
    (next.payload["ALLINVENTORYENTRIES.LIST"] ||
      next.payload["INVENTORYENTRIES.LIST"] ||
      next.payload.line_items)
  )
    return next.date && next.date < cutover.slice(0, 10)
      ? "new_backdated"
      : "post_cutover_operation";
  if (["receipt", "payment", "credit"].includes(next.kind))
    return "external_payment";
  if (
    [
      "invoice",
      "purchase",
      "sales_order",
      "purchase_order",
      "job_work",
      "stock_movement",
      "unknown",
    ].includes(next.kind)
  )
    return next.date && next.date < cutover.slice(0, 10)
      ? "new_backdated"
      : "post_cutover_operation";
  return ["items", "batches", "godowns"].includes(next.dataset)
    ? "stock_drift"
    : "new_history";
}
