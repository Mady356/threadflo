import { calculate, number, type VoucherDocument } from "./voucher-config";
import { invoiceInterstate } from "./purchase-invoice";
import { applyPurchaseAmount, financialCents as cents, purchaseFinancialPosition, purchaseLineDeltas, type PurchaseFinancialState, type PurchaseFinancialAdjustment } from "./purchase-financial-basis";
export type AmountAdjustment = PurchaseFinancialAdjustment;
export function purchaseAdjustment(original: VoucherDocument, recordedTotal: number, prior: AmountAdjustment[], target: string, value: number, state?: PurchaseFinancialState) {
  const check = calculate(original, invoiceInterstate(original));
  if (Math.abs(check.net - recordedTotal) > 0.011) throw Error("The original invoice amount needs review before correction.");
  if (!Number.isFinite(value) || value < 0 || value !== cents(value) || value > 100000000) throw Error("Enter a valid corrected rate or charge.");
  const financialState = state || { version: "", lineIds: original.lines.map(line => line.id), returns: [], adjustments: prior };
  const position = purchaseFinancialPosition(original, recordedTotal, financialState);
  const current = position.current;
  const line = target.startsWith("line:") ? current.lines.find(row => row.id === target.slice(5)) : undefined;
  const originalValue = line ? number(line.rate) : number(current.h[target]);
  const corrected = structuredClone(current);
  applyPurchaseAmount(corrected, target, value);
  const lineDeltas = purchaseLineDeltas(current, corrected, position.quantities);
  const component = (key: "base" | "cgst" | "sgst" | "igst" | "other" | "total") => cents(lineDeltas.reduce((sum, row) => sum + row[key], 0));
  const total = component("total");
  if (!total || position.balance + total < -0.011) throw Error("The correction must change the payable for units kept, without making its basis negative.");
  return { target, originalValue, correctedValue: value, base: component("base"), cgst: component("cgst"), sgst: component("sgst"), igst: component("igst"), other: component("other"), total, before: position.balance, after: cents(position.balance + total), lineDeltas, financialVersion: financialState.version };
}
