import type { Receipt, VisitRecord } from "./sales-visit";
import { invoiceBalance } from "./sales-finance";
import type { VoucherLine } from "./voucher-config";

/** I04's inclusive subtotals precede its separate bill discount. Use the saved
 * gross only, not today's tax/master. Otherwise retain the settled source value
 * and explicitly say the invoice total already includes the bill discount. */
export function invoiceLineDisplay(record: VisitRecord, line: VoucherLine) {
  const doc = record.document.document,
    snapshot = doc.taxSnapshot,
    taxLine = snapshot?.lines.find((row) => row.id === line.id),
    issuedLine = record.lines?.find((row) => row.id === line.id),
    settled =
      issuedLine?.total ??
      (taxLine?.amount === undefined ? undefined : taxLine.amount / 100),
    percent = Number(line.disc || 0);
  if (
    snapshot?.inclusive &&
    taxLine &&
    Number(doc.h.discount_ch) > 0 &&
    ![doc.h.freight, doc.h.packing, doc.h.other_ch].some(Number) &&
    Number.isSafeInteger(taxLine.gross) &&
    Number.isFinite(percent) &&
    percent >= 0 &&
    percent <= 100
  ) {
    return {
      amount:
        (taxLine.gross - Math.round((taxLine.gross * percent) / 100)) / 100,
      beforeBillDiscount: true,
    };
  }
  return { amount: settled, beforeBillDiscount: false };
}

const cashModes = new Set(["Cash", "UPI", "Card", "Bank transfer"]);
const appliedModes = new Set([
  "Return credit",
  "Adjustment credit",
  "Advance applied",
  "Sales advance",
]);

/** Display projection only. Credit/advance allocations are not newly received
 * money, and an unknown method must never become Cash by fallback. */
export function invoiceReceipts(record: Pick<VisitRecord, "receipts">) {
  const receipts = record.receipts || [];
  return {
    received: receipts.filter((r) => cashModes.has(r.mode)),
    applied: receipts.filter((r) => appliedModes.has(r.mode)),
    refunds: receipts.filter((r) => r.mode === "Refund"),
    other: receipts.filter(
      (r) =>
        !cashModes.has(r.mode) &&
        !appliedModes.has(r.mode) &&
        r.mode !== "Refund",
    ),
  };
}

export function receiptLabel(receipt: Pick<Receipt, "mode">) {
  return `${appliedModes.has(receipt.mode) ? "Applied" : cashModes.has(receipt.mode) ? "Received" : receipt.mode === "Refund" ? "Refund recorded" : "Recorded"} · ${receipt.mode}`;
}

export function invoicePaymentStatus(record: VisitRecord) {
  const due = invoiceBalance(record);
  if (due <= 0) return record.returned || record.adjusted ? "Settled" : "Paid";
  return record.paid > 0 ? "Partially paid" : "Unpaid";
}

export function invoiceDate(value: unknown) {
  const date = String(value || "");
  if (!/^\d{4}-\d{2}-\d{2}(?:T|$)/.test(date)) return date;
  const parsed = new Date(`${date.slice(0, 10)}T12:00:00Z`);
  return Number.isFinite(parsed.getTime())
    ? parsed.toLocaleDateString("en-IN", {
        day: "numeric",
        month: "short",
        year: "numeric",
        timeZone: "UTC",
      })
    : date;
}

/** Group split methods only when the persisted event ID proves the same receipt
 * operation. Never synthesize a receipt number from an array index or UUID. */
export function receiptEvents(receipts: Receipt[]) {
  const events = new Map<string, Receipt[]>();
  for (const receipt of receipts) {
    const key = receipt.event_id || receipt.id;
    const rows = events.get(key) || [];
    rows.push(receipt);
    events.set(key, rows);
  }
  return Array.from(events, ([id, rows]) => ({
    id,
    rows,
    amount:
      rows.reduce((sum, row) => sum + Math.round(Number(row.amount) * 100), 0) /
      100,
  }));
}
