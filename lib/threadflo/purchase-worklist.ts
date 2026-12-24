import { calculate, type VoucherDocument } from "./voucher-config";
import { invoiceInterstate } from "./purchase-invoice";
export type PurchaseRecordSummary = {
  reference: string | null;
  invoice: string | null;
  invoiceDate?: string | null;
  quantities: Array<{ unit: string | null; quantity: number }>;
  total: number | null;
};
export function purchaseQuantityText(rows: PurchaseRecordSummary["quantities"]) {
  return rows.map(row => `${Math.round(row.quantity * 1000) / 1000} ${row.unit || 'units'}`).join(' / ');
}
export type PurchaseRecord = {
  id: string;
  key?: string;
  doc: VoucherDocument;
  stage: "draft" | "received" | "posted";
  savedAt: number;
  href: string;
  local?: boolean;
  itemCount?: number;
  /** Draft amount worked out by the server: the list row itself carries no item lines. */
  draftTotal?: number;
  summary?: PurchaseRecordSummary;
  /** The search the server matched to an item on this purchase. The list row itself carries no item lines. */
  matchedItem?: string;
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

/** What a draft currently adds up to. The supplier's printed total wins; an
 * unfinished line gives no amount rather than a misleading one. */
export function draftTotal(doc: VoucherDocument): number | undefined {
  if (typeof doc.sourceTotal === "number" && Number.isFinite(doc.sourceTotal)) return doc.sourceTotal;
  const filled = (value: unknown) => value !== "" && value != null && Number.isFinite(Number(value));
  if (!doc.lines?.length || doc.lines.some(line => !filled(line.qty) || !filled(line.rate) || !filled(line.gst))) return undefined;
  const total = calculate(doc, invoiceInterstate(doc)).net;
  return Number.isFinite(total) && total > 0 ? total : undefined;
}

export type OpenPurchaseReceipt = {
  purchaseId: string;
  supplier: string;
  reference: string;
  quantities: Array<{ unit: string; received: number; invoiced: number }>;
};
/** A recorded purchase with less received than invoiced, or null when it is complete. */
export function openReceipt(row: { purchase_id: unknown; header: unknown; lines: unknown }): OpenPurchaseReceipt | null {
  const header = (row.header || {}) as Record<string, unknown>,
    units = new Map<string, { received: number; invoiced: number }>();
  if (!row.purchase_id || !Array.isArray(row.lines)) return null;
  for (const line of row.lines as Array<Record<string, unknown>>) {
    const invoiced = Number(line?.qty),
      // An absent received quantity means the whole line arrived.
      received = line?.receivedQty == null || line.receivedQty === '' ? invoiced : Number(line.receivedQty);
    if (!Number.isFinite(invoiced) || !Number.isFinite(received)) return null;
    const unit = String(line.unit || 'pcs'), total = units.get(unit) || { received: 0, invoiced: 0 };
    units.set(unit, { received: total.received + received, invoiced: total.invoiced + invoiced });
  }
  const quantities = [...units].map(([unit, total]) => ({ unit, received: Math.round(total.received * 1000) / 1000, invoiced: Math.round(total.invoiced * 1000) / 1000 }));
  if (!quantities.some(row => row.received < row.invoiced)) return null;
  const reference = [header.vchr, header.bill_no].find(value => typeof value === 'string' && value.trim() && value !== 'Auto on confirmation');
  return { purchaseId: String(row.purchase_id), supplier: String(header.supplier_name || 'Supplier not recorded'), reference: String(reference || 'Purchase'), quantities };
}
/** "28 of 30 received · 2 pcs to arrive" */
export function openReceiptText(row: OpenPurchaseReceipt) {
  const several = row.quantities.length > 1;
  return row.quantities.filter(total => total.received < total.invoiced).map(total =>
    `${total.received} of ${total.invoiced}${several ? ` ${total.unit}` : ''} received · ${Math.round((total.invoiced - total.received) * 1000) / 1000} ${total.unit} to arrive`).join(' · ');
}
/** "edited today", so two drafts for one supplier can be told apart. */
export function editedText(savedAt: number, now = Date.now()) {
  const day = (value: number) => { const date = new Date(value); return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime(); },
    days = Math.round((day(now) - day(savedAt)) / 86_400_000);
  return days === 0 ? 'edited today' : days === 1 ? 'edited yesterday'
    : `edited ${new Date(savedAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}`;
}
