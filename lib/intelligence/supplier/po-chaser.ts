/**
 * Purchase-order chaser.
 *
 * From purchase orders and goods receipts it lists what is open, overdue,
 * short-supplied and over-supplied, and drafts one follow-up per supplier for a
 * member of staff to complete and send. Nothing is sent from here.
 *
 * A purchase order with no expected date is "no date promised". It is never late.
 */
import {
  type Caveat,
  NO_ACTIONS,
  type NoActions,
  daysBetween,
  fingerprint,
  isIsoDate,
  normaliseName,
  normaliseUnit,
  quote,
  revision,
} from "./shared";

export type PurchaseOrder = {
  poId: string;
  supplier: string;
  orderDate?: string | null;
  /** The date the supplier promised. null = none recorded. */
  expectedDate: string | null;
  status?: "open" | "closed" | "cancelled" | null;
  lines: {
    lineId: string;
    item: string;
    unit: string | null;
    orderedQty: number | null;
  }[];
};
export type GoodsReceipt = {
  receiptId: string;
  poId: string | null;
  lineId?: string | null;
  item?: string | null;
  receivedDate: string | null;
  receivedQty: number | null;
  unit?: string | null;
};
export type PoChaserInput = {
  asOf: string;
  purchaseOrders: PurchaseOrder[];
  receipts: GoodsReceipt[];
  /** Days after the expected date before a line counts as overdue. Default 0. */
  graceDays?: number;
};

export type PoLineState =
  | "open"
  | "no_date_promised"
  | "overdue"
  | "short_supplied"
  | "over_supplied"
  | "complete"
  | "unknown";

export type PoLineStatus = {
  poId: string;
  lineId: string;
  supplier: string;
  item: string;
  unit: string | null;
  orderedQty: number | null;
  /** null when a receipt for this line has no quantity or a different unit. */
  receivedQty: number | null;
  outstandingQty: number | null;
  expectedDate: string | null;
  state: PoLineState;
  /** Days past the expected date as of `asOf`; null when not late or no date was promised. */
  daysLate: number | null;
  /** For complete lines: days the last receipt came after the expected date (0 = on time). */
  deliveredDaysLate: number | null;
  receiptIds: string[];
  reason: string;
};

export type SupplierFollowUp = {
  supplier: string;
  fingerprint: string;
  revision: string;
  lines: PoLineStatus[];
  draft: {
    label: "Draft for staff to complete and send";
    sendBy: "staff";
    text: string;
  };
};

export type PoChaserResult = {
  kind: "purchase_order_chase";
  fingerprint: string;
  revision: string;
  asOf: string;
  lines: PoLineStatus[];
  counts: Record<PoLineState, number>;
  followUps: SupplierFollowUp[];
  unmatchedReceipts: { receiptId: string; reason: string }[];
  caveats: Caveat[];
  authorizedActions: NoActions;
};

const CHASE: PoLineState[] = [
  "overdue",
  "short_supplied",
  "over_supplied",
  "no_date_promised",
];
const qty = (value: number) => String(Math.round(value * 1000) / 1000);
const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export function chasePurchaseOrders(input: PoChaserInput): PoChaserResult {
  if (!isIsoDate(input.asOf))
    throw new Error("asOf must be an ISO date (YYYY-MM-DD).");
  const grace = Math.max(0, Math.floor(input.graceDays ?? 0));
  const caveats: Caveat[] = [];
  const unmatchedReceipts: PoChaserResult["unmatchedReceipts"] = [];
  const orders = new Map<string, PurchaseOrder>();
  for (const po of input.purchaseOrders) {
    if (orders.has(po.poId)) {
      caveats.push({
        code: "source_conflict",
        detail: `Purchase order ${quote(po.poId, 30)} appears more than once. The first copy was used.`,
      });
      continue;
    }
    orders.set(po.poId, po);
  }

  // Receipts are tied to a line by id, or by an exact item name that is unique on the order.
  const byLine = new Map<string, GoodsReceipt[]>();
  for (const receipt of input.receipts) {
    const id = quote(receipt.receiptId, 30);
    const po = receipt.poId ? orders.get(receipt.poId) : undefined;
    if (!po) {
      unmatchedReceipts.push({
        receiptId: id,
        reason: receipt.poId
          ? "Its purchase order is not in the orders supplied."
          : "It names no purchase order.",
      });
      continue;
    }
    let line = receipt.lineId
      ? po.lines.find((l) => l.lineId === receipt.lineId)
      : undefined;
    if (!line && !receipt.lineId && receipt.item) {
      const same = po.lines.filter(
        (l) => normaliseName(l.item) === normaliseName(receipt.item),
      );
      if (same.length === 1) line = same[0];
    }
    if (!line) {
      unmatchedReceipts.push({
        receiptId: id,
        reason:
          "It could not be tied to exactly one line of its purchase order.",
      });
      continue;
    }
    const key = `${po.poId}\u0000${line.lineId}`;
    byLine.set(key, [...(byLine.get(key) ?? []), receipt]);
  }
  if (unmatchedReceipts.length)
    caveats.push({
      code: "unmatched_receipts",
      detail: `${unmatchedReceipts.length} receipt(s) could not be tied to an order line and were not counted. Lines may show less received than actually arrived.`,
    });

  const lines: PoLineStatus[] = [];
  for (const po of [...orders.values()].sort((a, b) => cmp(a.poId, b.poId))) {
    if (po.status === "cancelled") continue;
    const expected = isIsoDate(po.expectedDate) ? po.expectedDate : null;
    if (po.expectedDate && !expected)
      caveats.push({
        code: "source_conflict",
        detail: `Purchase order ${quote(po.poId, 30)} has an expected date that is not a real date. It is treated as no date promised.`,
      });
    for (const line of po.lines) {
      const receipts = byLine.get(`${po.poId}\u0000${line.lineId}`) ?? [];
      const unit = normaliseUnit(line.unit);
      const base = {
        poId: quote(po.poId, 30),
        lineId: quote(line.lineId, 30),
        supplier: quote(po.supplier, 60),
        item: quote(line.item, 60),
        unit: line.unit ? quote(line.unit, 12) : null,
        orderedQty: line.orderedQty,
        expectedDate: expected,
        receiptIds: receipts.map((r) => quote(r.receiptId, 30)),
      };
      const unknown = (reason: string): PoLineStatus => ({
        ...base,
        receivedQty: null,
        outstandingQty: null,
        state: "unknown",
        daysLate: null,
        deliveredDaysLate: null,
        reason,
      });
      if (
        line.orderedQty === null ||
        !Number.isFinite(line.orderedQty) ||
        line.orderedQty <= 0
      ) {
        lines.push(
          unknown(
            "The ordered quantity is missing, so nothing can be said about this line.",
          ),
        );
        continue;
      }
      if (
        receipts.some(
          (r) =>
            r.receivedQty === null ||
            !Number.isFinite(r.receivedQty) ||
            r.receivedQty < 0,
        )
      ) {
        lines.push(
          unknown(
            "A receipt for this line has no usable quantity. A missing quantity is not counted as zero.",
          ),
        );
        continue;
      }
      const sameUnit = (other: string) =>
        unit
          ? normaliseUnit(other) === unit
          : normaliseName(other) === normaliseName(line.unit);
      if (receipts.some((r) => r.unit && !sameUnit(r.unit))) {
        lines.push(
          unknown(
            "A receipt for this line is in a different or unrecognised unit from the order.",
          ),
        );
        continue;
      }
      const received = receipts.reduce((n, r) => n + (r.receivedQty ?? 0), 0);
      const outstanding =
        Math.round((line.orderedQty - received) * 1000) / 1000;
      const late = expected ? daysBetween(expected, input.asOf) : null;
      const isLate = late !== null && late > grace;
      const dates = receipts
        .map((r) => r.receivedDate)
        .filter(isIsoDate)
        .sort();
      let state: PoLineState,
        reason: string,
        deliveredDaysLate: number | null = null;
      if (outstanding < 0) {
        state = "over_supplied";
        reason = `${qty(received)} received against ${qty(line.orderedQty)} ordered.`;
      } else if (outstanding === 0) {
        state = "complete";
        deliveredDaysLate =
          expected && dates.length === receipts.length && dates.length
            ? Math.max(0, daysBetween(expected, dates[dates.length - 1]))
            : null;
        reason = "Received in full.";
      } else if (po.status === "closed") {
        state = "short_supplied";
        reason = `The order is closed with ${qty(outstanding)} of ${qty(line.orderedQty)} not received.`;
      } else if (!expected) {
        state = "no_date_promised";
        reason = `${qty(outstanding)} of ${qty(line.orderedQty)} not yet received. No date was promised, so it is not counted as late.`;
      } else if (!isLate) {
        state = "open";
        reason = `${qty(outstanding)} of ${qty(line.orderedQty)} not yet received. Expected by ${expected}.`;
      } else if (received > 0) {
        state = "short_supplied";
        reason = `${qty(received)} of ${qty(line.orderedQty)} received. ${qty(outstanding)} still pending, ${late} day(s) past ${expected}.`;
      } else {
        state = "overdue";
        reason = `Nothing received. ${late} day(s) past ${expected}.`;
      }
      lines.push({
        ...base,
        receivedQty: received,
        outstandingQty: outstanding,
        state,
        daysLate:
          isLate && (state === "overdue" || state === "short_supplied")
            ? late
            : null,
        deliveredDaysLate,
        reason,
      });
    }
  }

  const counts = {
    open: 0,
    no_date_promised: 0,
    overdue: 0,
    short_supplied: 0,
    over_supplied: 0,
    complete: 0,
    unknown: 0,
  };
  for (const line of lines) counts[line.state] += 1;

  const bySupplier = new Map<string, PoLineStatus[]>();
  for (const line of lines.filter((l) => CHASE.includes(l.state))) {
    const key = normaliseName(line.supplier);
    bySupplier.set(key, [...(bySupplier.get(key) ?? []), line]);
  }
  const followUps: SupplierFollowUp[] = [...bySupplier]
    .sort(([a], [b]) => cmp(a, b))
    .map(([key, rows]) => {
      rows.sort(
        (a, b) =>
          (b.daysLate ?? -1) - (a.daysLate ?? -1) ||
          cmp(a.poId, b.poId) ||
          cmp(a.lineId, b.lineId),
      );
      const unit = (l: PoLineStatus) => (l.unit ? ` ${l.unit}` : "");
      const bullet = (l: PoLineStatus) => {
        const head = `- PO ${l.poId}, ${l.item}: ordered ${qty(l.orderedQty!)}${unit(l)}, received ${qty(l.receivedQty!)}${unit(l)}`;
        if (l.state === "over_supplied")
          return `${head}. ${qty(-l.outstandingQty!)}${unit(l)} more than ordered arrived. [Staff to confirm: keep or return the extra]`;
        if (l.state === "no_date_promised")
          return `${head}, ${qty(l.outstandingQty!)}${unit(l)} pending. No delivery date on our record. Please share one.`;
        return `${head}, ${qty(l.outstandingQty!)}${unit(l)} pending${l.expectedDate ? `, was due ${l.expectedDate}` : ""}${l.daysLate ? ` (${l.daysLate} day(s) ago)` : ""}.`;
      };
      const text = [
        "Namaste [Staff to confirm: contact name],",
        "This is about the following order lines as on our records on " +
          input.asOf +
          ":",
        ...rows.map(bullet),
        "Please confirm the dispatch date for the pending quantity: [Staff to confirm: date being asked for]",
        "[Staff to confirm: anything agreed by phone that our records do not show]",
        "Thank you, [Staff to confirm: your name and shop name]",
      ].join("\n");
      return {
        supplier: rows[0].supplier,
        fingerprint: fingerprint("po-chase-supplier", key),
        revision: revision(rows),
        lines: rows,
        draft: {
          label: "Draft for staff to complete and send",
          sendBy: "staff",
          text,
        },
      };
    });

  if (!orders.size)
    caveats.push({
      code: "source_missing",
      detail: "No purchase orders were supplied.",
    });
  caveats.push({
    code: "records_only",
    detail:
      "This reflects the orders and receipts supplied. Goods that arrived but were not entered as a receipt will show as pending.",
  });
  const body = {
    lines,
    followUps: followUps.map((f) => f.revision),
    unmatchedReceipts,
    caveats,
  };
  return {
    kind: "purchase_order_chase",
    fingerprint: fingerprint("po-chase", [...orders.keys()].sort()),
    revision: revision(body),
    asOf: input.asOf,
    lines,
    counts,
    followUps,
    unmatchedReceipts,
    caveats,
    authorizedActions: NO_ACTIONS,
  };
}
