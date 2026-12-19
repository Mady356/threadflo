import type { SalesFinancialState } from "../server/sales-finance";
import type { VoucherDocument } from "./voucher-config";
import type { SalesReturnRecord } from "./sales-return-documents";

/** The paper describes the recorded adjustment at issue. Later payouts and
 * changes in outstanding belong to the linked payment and invoice histories. */
export function goodsAdjustmentDocument(
  invoice: VoucherDocument,
  entry?: SalesFinancialState["adjustments"][number],
): SalesReturnRecord | null {
  if (!entry || !entry.reference || !invoice.h.issued_invoice_number ||
      !Number.isFinite(entry.amount) || entry.amount <= 0 ||
      entry.snapshot?.amount !== entry.amount || entry.snapshot.lines.length !== 1)
    return null;

  const change = entry.snapshot.lines[0];
  const line = invoice.lines.find(row => row.id === change.lineId);
  if (!line || line.serviceOnly || !(change.quantity > 0)) return null;
  const allocation = entry.snapshot.allocations?.find(row => row.lineId === line.id);
  if (allocation?.returned || change.quantity !== Number(line.qty)) return null;
  const before = allocation?.before.amount ?? entry.snapshot.original.lines.find(row => row.id === line.id)?.amount;
  const after = allocation?.after.amount ?? entry.snapshot.revised.lines.find(row => row.id === line.id)?.amount;
  if (before === undefined || after === undefined || !Number.isSafeInteger(before) ||
      !Number.isSafeInteger(after) || after < 0 || before - after !== Math.round(entry.amount * 100))
    return null;

  const money = (amount: number) => "₹" + amount.toLocaleString("en-IN", { maximumFractionDigits: 2 });
  let settlement: [string, string];
  let note: string;
  if (entry.balanceReduction === entry.amount && typeof entry.balanceAfter === "number" &&
      Number.isFinite(entry.balanceAfter) && entry.balanceAfter >= 0) {
    settlement = ["Outstanding", money(entry.balanceAfter)];
    note = "No cash refund or stock change.";
  } else if (entry.balanceReduction === 0 && entry.settlement === "Store credit") {
    settlement = ["Store credit issued", money(entry.amount)];
    note = "No stock movement or cash payout.";
  } else if (entry.balanceReduction === 0 && entry.settlement === "Refund later") {
    settlement = ["Refund due", money(entry.amount)];
    note = "Original invoice stays as issued. Stock is unchanged.";
  } else {
    return null;
  }

  const reference = String(invoice.h.issued_invoice_number);
  return {
    context: entry.reference + " · " + reference,
    issuer: String(invoice.h.seller_name || "Issuer not recorded"),
    reference: entry.reference,
    rows: [
      ["Customer", String(invoice.h.customer_name || "Walk-in")],
      ["Original invoice", reference],
      ["Original line amount", money(before / 100)],
      ["Corrected amount", money(after / 100)],
      ["Reduction", money(entry.amount)],
      settlement,
    ],
    notes: [entry.reason.replace(/[.\s]+$/, "") + ". " + note],
  };
}
