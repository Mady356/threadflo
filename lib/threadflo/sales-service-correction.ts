import type { VisitRecord } from "./sales-visit";
import type { VoucherLine } from "./voucher-config";
import type { AmountCorrectionPreview } from "./sales-finance";

type Adjustment = {
  id: string;
  reference: string;
  amount: number;
  settlement: string;
  balanceReduction?: number;
  reason: string;
  snapshot?: AmountCorrectionPreview;
};

/** Use the saved before/after components of this ADJ. The current price or
 * available credit can change after issue and cannot describe the original. */
export function serviceCreditAdjustment(
  lines: VoucherLine[],
  entry?: Adjustment,
) {
  if (
    !entry ||
    entry.settlement !== "Store credit" ||
    entry.balanceReduction !== 0 ||
    !entry.reference ||
    entry.amount <= 0 ||
    entry.snapshot?.lines.length !== 1
  )
    return null;
  const snapshot = entry.snapshot,
    change = snapshot.lines[0];
  const line = lines.find((row) => row.id === change.lineId);
  if (!line?.serviceOnly || Number(line.qty) !== 1 || change.quantity !== 1)
    return null;
  const allocation = snapshot.allocations?.find(
    (row) => row.lineId === change.lineId,
  );
  const before =
    allocation?.before.amount ??
    snapshot.original.lines.find((row) => row.id === change.lineId)?.amount;
  const after =
    allocation?.after.amount ??
    snapshot.revised.lines.find((row) => row.id === change.lineId)?.amount;
  if (
    before === undefined ||
    after === undefined ||
    !Number.isSafeInteger(before) ||
    !Number.isSafeInteger(after) ||
    after < 0 ||
    before - after !== Math.round(entry.amount * 100) ||
    snapshot.amount !== entry.amount
  )
    return null;
  return { line, before: before / 100, after: after / 100, entry };
}

export function mixedInvoiceServiceCredit(record: VisitRecord) {
  if (
    !record.adjusted ||
    record.returned ||
    record.amountCorrections?.length !== 1
  )
    return null;
  const entry = record.amountCorrections[0];
  return record.adjusted === entry.amount
    ? serviceCreditAdjustment(record.document.document.lines, entry)
    : null;
}
