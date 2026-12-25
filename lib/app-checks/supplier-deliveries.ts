/**
 * What one supplier's posted bills, receipts and returns show for the last 6 months.
 *
 * Maps saved rows to the supplier scorecard and turns its counts into a small view.
 * "Billed" is the quantity on the posted purchase: no order quantity or promised date
 * is recorded, so nothing is said about late deliveries. Server only: the scorecard
 * uses node:crypto, so screens import only the types from this file.
 */
import { SCORECARD_DEFAULTS, scoreSuppliers, type ScorePrice, type ScoreReceipt } from "@/lib/intelligence/supplier/scorecard";
import { addDays, quote, rupeesToPaise } from "@/lib/intelligence/supplier/shared";

/**
 * Nothing records that a supplier will not send the rest, and a receipt stays open for
 * later pieces. So a bill still missing pieces counts as short only after this many
 * days without a new receipt. Until then it is shown as waiting and left out.
 */
export const WAITING_DAYS = 30;

type Num = number | string | null | undefined;
export type DeliveryRows = {
  /** Today in the business calendar. */
  asOf: string;
  supplier: string;
  /** Confirmed purchases of this supplier in this branch, dated inside the window. */
  bills: { id: string; date: string | null; lines: { productId: string | null; unit: string | null; rate: Num }[] }[];
  receipts: { purchaseId: string; receivedOn: string | null; lines: unknown; resolution?: string | null; replaced?: string | null }[];
  /** Later receipts on the same bill. */
  laterReceipts: { purchaseId: string; on: string }[];
  /** Posted return lines. Lines saved together share a batch. */
  returns: { id: string; purchaseId: string; on: string | null; quantity: Num; batchId: string | null }[];
  creditedBatches: string[];
  /** Bills whose item rate was corrected after posting: their saved rate is not the final one. */
  rateCorrected: string[];
  showRates: boolean;
};
export type SupplierDeliveriesView = {
  title: string;
  detail: string;
  context: string;
  sections: { heading: string; rows: { label: string; value: string }[] }[];
  note: string;
};

const amount = (value: unknown): number | null => {
  if (value === null || value === undefined || value === "" || typeof value === "boolean") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
};
const round = (value: number) => Math.round(value * 1000) / 1000;

/** Billed and received totals of a posted purchase, or null when any line cannot be read. */
function quantities(lines: unknown): { billed: number; received: number } | null {
  if (!Array.isArray(lines) || !lines.length) return null;
  let billed = 0, received = 0;
  for (const line of lines as { qty?: unknown; receivedQty?: unknown }[]) {
    const qty = amount(line?.qty);
    // A blank received quantity was posted to stock as the full billed quantity.
    const got = line?.receivedQty === undefined || line.receivedQty === null || line.receivedQty === "" ? qty : amount(line.receivedQty);
    if (qty === null || got === null) return null;
    billed += qty;
    received += Math.min(got, qty);
  }
  return { billed: round(billed), received: round(received) };
}

const replacedIds = (value: string | null | undefined): string[] => {
  try {
    const ids: unknown = JSON.parse(value || "[]");
    return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
};

export function supplierDeliveries(rows: DeliveryRows): SupplierDeliveriesView | null {
  const receipts = new Map(rows.receipts.map((row) => [row.purchaseId, row]));
  // A bill recorded again in place of an earlier one leaves the earlier one reversed.
  const replaced = new Set(rows.receipts.flatMap((row) => row.resolution === "replace" ? replacedIds(row.replaced) : []));
  const returnedQty = new Map<string, number>();
  for (const row of rows.returns) returnedQty.set(row.purchaseId, (returnedQty.get(row.purchaseId) || 0) + (amount(row.quantity) ?? 0));
  const lastReceipt = new Map<string, string>();
  for (const { purchaseId, on } of rows.laterReceipts) if (on > (lastReceipt.get(purchaseId) || "")) lastReceipt.set(purchaseId, on);

  const supplier = "supplier"; // One supplier is read at a time; its name is only for the page.
  const openAfter = addDays(rows.asOf, -WAITING_DAYS);
  const windowFrom = addDays(rows.asOf, -SCORECARD_DEFAULTS.windowDays);
  let waiting = 0;
  const kept: DeliveryRows["bills"] = [];
  const scored = rows.bills.flatMap((bill): ScoreReceipt[] => {
    if (replaced.has(bill.id)) return [];
    const receipt = receipts.get(bill.id);
    const total = quantities(receipt?.lines);
    // Everything that came was returned: this is how a purchase is reversed.
    if (total && total.received > 0 && round(returnedQty.get(bill.id) || 0) >= total.received) return [];
    kept.push(bill);
    const result = (receivedQty: number | null): ScoreReceipt[] => [{
      supplier, receiptId: bill.id, receivedDate: bill.date, expectedDate: null, orderedQty: total?.billed ?? null, receivedQty,
    }];
    if (!total || total.received >= total.billed) return result(total?.received ?? null);
    const last = lastReceipt.get(bill.id) || receipt?.receivedOn || null;
    if (total.received === 0 || !last || last > openAfter) {
      if (bill.date && bill.date >= windowFrom && bill.date <= rows.asOf) waiting += 1;
      return result(null);
    }
    return result(total.received);
  });

  const credited = new Set(rows.creditedBatches);
  const batches = new Map<string, { date: string | null; accepted: boolean | null }>();
  for (const row of rows.returns) if (!replaced.has(row.purchaseId))
    batches.set(row.batchId || `line:${row.id}`, { date: row.on, accepted: row.batchId && credited.has(row.batchId) ? true : null });

  const corrected = new Set(rows.rateCorrected);
  const prices: ScorePrice[] = [];
  if (rows.showRates) {
    // One item at two rates on the same day (for example by size) has no single rate, so that day is left out.
    const days = new Map<string, ScorePrice | null>();
    for (const bill of kept) if (!corrected.has(bill.id)) for (const line of bill.lines) {
      const ratePaise = rupeesToPaise(amount(line.rate));
      if (!line.productId || !ratePaise) continue;
      const key = JSON.stringify([line.productId, line.unit, bill.date]), known = days.get(key);
      if (known === undefined) days.set(key, { supplier, item: line.productId, unit: line.unit, date: bill.date, ratePaise });
      else if (known && known.ratePaise !== ratePaise) days.set(key, null);
    }
    prices.push(...[...days.values()].filter((row): row is ScorePrice => row !== null));
  }

  const card = scoreSuppliers({
    asOf: rows.asOf,
    receipts: scored,
    returns: [...batches.values()].map((batch) => ({ supplier, date: batch.date, qty: null, accepted: batch.accepted })),
    ...(rows.showRates ? { prices } : {}),
  }).suppliers[0];
  if (!card || card.shortSupply.status !== "measured") return null;
  const { count, samples } = card.shortSupply;

  const sections: SupplierDeliveriesView["sections"] = [{
    heading: "Pieces",
    rows: [
      { label: "Deliveries", value: String(samples) },
      { label: "Fewer pieces than billed", value: String(count) },
      ...(waiting ? [{ label: "Still waiting for pieces, not counted", value: String(waiting) }] : []),
    ],
  }];
  if (card.returns.status === "measured") {
    const sent = card.returns.count ?? 0;
    sections.push({
      heading: "Returns",
      rows: [
        { label: "Sent back", value: sent ? `${sent} ${sent === 1 ? "time" : "times"}` : "None" },
        ...(sent ? [{ label: "Credit note recorded", value: `${card.returns.accepted} of ${sent}` }] : []),
      ],
    });
  }
  if (card.priceDrift.status === "measured") sections.push({
    heading: "Rates",
    rows: [
      { label: "Items bought more than once", value: String(card.priceDrift.samples) },
      { label: "Rate went up", value: String(card.priceDrift.count) },
    ],
  });
  return {
    title: "Deliveries",
    detail: `${count || "None"} of ${samples} came short`,
    context: [quote(rows.supplier, 60), "last 6 months"].filter(Boolean).join(" · "),
    sections,
    note: `${count || waiting ? `Missing pieces count only after ${WAITING_DAYS} days with nothing more received. ` : ""}No overall score. Threadflo does not record promised dates yet, so it cannot say if a delivery was late.`,
  };
}
