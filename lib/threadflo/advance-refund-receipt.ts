import type {
  AdvanceManagementRequest,
  AdvanceManagementResult,
} from "./sales-advance-management";
import type { SalesReturnRecord } from "./sales-return-documents";

export function advanceRefundReceipt(
  result: AdvanceManagementResult,
  payout: Extract<AdvanceManagementRequest, { action: "refund_payment" }>,
  issuer: string,
): SalesReturnRecord {
  const money = (amount: number) =>
    "₹" + amount.toLocaleString("en-IN", { maximumFractionDigits: 2 });
  const { state } = result;
  return {
    context: state.order.reference,
    reference: result.operation,
    issuer,
    rows: [
      ["Customer", state.order.customer.name],
      ["Original order", state.order.reference],
      ["Refund paid", money(result.amount)],
      ["Method", payout.method === "Bank transfer" ? "Bank" : payout.method],
      ["Refund remaining", money(state.refundDue)],
    ],
    notes: ["No new tax invoice or stock movement."],
  };
}
