import { refundMethods, type RefundState } from "./sales-refunds";
const object = (value: unknown): value is Record<string, unknown> =>
  Boolean(value && typeof value === "object" && !Array.isArray(value));
export type CorrectionLink = {
  id: string;
  reference: string;
  amount: number;
  settlement: string;
  balanceReduction?: number;
  balanceAfter?: number | null;
};
/** Project only recorded evidence. In particular an ADJ does not invent an
 * RF/SC number, method, or a payment that was not actually recorded. */
export function correctionSettlementText(
  entry: CorrectionLink,
  refunds?: RefundState | null,
) {
  const value = (amount: number) =>
    "₹" + amount.toLocaleString("en-IN", { maximumFractionDigits: 2 });
  const reduction = entry.balanceReduction;
  if (Number.isFinite(reduction) && reduction === entry.amount)
    return typeof entry.balanceAfter === "number" &&
      Number.isFinite(entry.balanceAfter) &&
      entry.balanceAfter >= 0
      ? "Outstanding reduced to " + value(entry.balanceAfter)
      : "Outstanding reduced by " + value(entry.amount);
  const refund = Number.isFinite(reduction)
    ? entry.amount - Number(reduction)
    : undefined;
  if (entry.settlement === "Store credit")
    return (
      (refund === undefined ? "" : value(refund) + " ") +
      "store credit recorded"
    );
  const payable = refunds?.payables.find((row) => row.id === entry.id);
  const payments =
    refunds?.payments.filter((row) => row.payable === entry.id) || [];
  if (payable && payable.remaining > 0)
    return "Refund due " + value(payable.remaining) + " · payment pending";
  if (payable && payable.remaining === 0 && payments.length) {
    return payments
      .map((row) =>
        [
          row.documentReference,
          row.reference,
          value(row.amount),
          row.method === "Bank transfer" ? "Bank" : row.method,
          "refund paid",
        ]
          .filter(Boolean)
          .join(" · "),
      )
      .join(" + ");
  }
  if (entry.settlement === "Refund paid")
    return (
      (refund === undefined ? "" : value(refund) + " ") +
      "refund recorded as paid · view payment history"
    );
  return refund === undefined
    ? "Refund obligation recorded · view payment history"
    : "Refund due " + value(refund) + " · payment history not loaded";
}
export function validCorrectionRefundState(
  value: unknown,
  visit?: string,
): value is RefundState {
  if (!object(value)) return false;
  const state = value;
  return (
    Array.isArray(state.payables) &&
    Array.isArray(state.payments) &&
    (state.next === null ||
      (Number.isSafeInteger(state.next) && Number(state.next) > 0)) &&
    state.payables.every(
      (row) =>
        object(row) &&
        typeof row.id === "string" &&
        typeof row.visit_id === "string" &&
        (visit === undefined || row.visit_id === visit) &&
        Number.isFinite(row.amount) &&
        Number(row.amount) >= 0 &&
        Number.isFinite(row.remaining) &&
        Number(row.remaining) >= 0 &&
        Number.isFinite(row.paid) &&
        Number(row.paid) >= 0 &&
        Math.round(Number(row.paid) * 100) +
          Math.round(Number(row.remaining) * 100) ===
          Math.round(Number(row.amount) * 100) &&
        refundMethods.includes(
          row.planned_method as (typeof refundMethods)[number],
        ) &&
        Number.isSafeInteger(row.revision) &&
        Number(row.revision) > 0 &&
        typeof row.accounting_date === "string" &&
        typeof row.created_at === "string",
    ) &&
    state.payments.every(
      (row) =>
        object(row) &&
        typeof row.id === "string" &&
        typeof row.payable === "string" &&
        refundMethods.includes(row.method as (typeof refundMethods)[number]) &&
        typeof row.reference === "string" &&
        (row.documentReference === undefined ||
          row.documentReference === null ||
          (typeof row.documentReference === "string" &&
            row.documentReference.length <= 200)) &&
        typeof row.date === "string" &&
        typeof row.created_at === "string" &&
        Number.isFinite(row.amount) &&
        Number(row.amount) > 0,
    )
  );
}
