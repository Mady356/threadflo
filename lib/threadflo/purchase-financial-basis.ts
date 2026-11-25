import { calculate, number, type VoucherDocument } from "./voucher-config";
import { invoiceInterstate } from "./purchase-invoice";
import { purchaseCreditBases, purchaseReturnValue, type PurchaseCreditBasis } from "./purchase-return-basis";

export const financialCents = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
export type PurchaseLineDelta = {
  documentLineId: string; quantity: number; base: number; cgst: number;
  sgst: number; igst: number; other: number; total: number;
};
export type PurchaseFinancialAdjustment = {
  id: string; revision: number; target: string; corrected_value: number;
  total_delta: number; tax_snapshot?: { lineDeltas?: PurchaseLineDelta[] };
};
export type PurchaseFinancialReturn = {
  id: string; product_id: string; quantity: number; total_amount: number;
  metadata: { sourceLine?: string };
  tax_snapshot?: { amount: number; taxable: number; cgst: number; sgst: number; igst: number; utgst?: number; roundOff: number } | null;
};
export type PurchaseFinancialState = {
  version: string; lineIds: string[]; returns: PurchaseFinancialReturn[];
  adjustments: PurchaseFinancialAdjustment[];
};
export function applyPurchaseAmount(document: VoucherDocument, target: string, value: number) {
  if (target.startsWith("line:")) {
    const line = document.lines.find((row) => row.id === target.slice(5));
    if (!line) throw Error("Choose an original invoice line.");
    if (line.gst === undefined || line.gst === "" || !String(line.hsn || "").trim())
      throw Error("The original HSN and GST need review.");
    line.rate = value;
  } else if (["freight", "packing", "other_ch"].includes(target)) document.h[target] = value;
  else throw Error("Choose an original rate or charge.");
}

/** Deltas use the installed invoice's discount/charge/GST rules and only kept
 * units. Cumulative cents reconcile each component across original source lines. */
export function purchaseLineDeltas(before: VoucherDocument, after: VoucherDocument, quantities: number[]): PurchaseLineDelta[] {
  const a = purchaseCreditBases(before, calculate(before, invoiceInterstate(before)).net);
  const b = purchaseCreditBases(after, calculate(after, invoiceInterstate(after)).net);
  const accumulated = { base: 0, cgst: 0, sgst: 0, igst: 0, total: 0 };
  const issued = { ...accumulated };
  return before.lines.map((line, index) => {
    const kept = quantities[index], full = number(line.qty);
    if (!Number.isFinite(kept) || kept < 0 || kept > full) throw Error("The kept quantities need review.");
    const delta = { documentLineId: line.id, quantity: kept } as PurchaseLineDelta;
    for (const key of ["base", "cgst", "sgst", "igst", "total"] as const) {
      accumulated[key] += (b[index][key] - a[index][key]) * kept / full;
      const rounded = financialCents(accumulated[key]);
      delta[key] = financialCents(rounded - issued[key]); issued[key] = rounded;
    }
    delta.other = financialCents(delta.total - delta.base - delta.cgst - delta.sgst - delta.igst);
    return delta;
  });
}

/** Financial custody is not current stock availability: sold/transferred units
 * are kept. Only posted source-linked supplier returns reduce the quantity. */
export function purchaseFinancialPosition(document: VoucherDocument, total: number, state: PurchaseFinancialState) {
  if (state.lineIds.length !== document.lines.length || new Set(state.lineIds).size !== state.lineIds.length)
    throw Error("The original invoice line identities need review.");
  const original = purchaseCreditBases(document, total);
  const remaining = original.map((basis) => ({ ...basis }));
  const returned = document.lines.map(() => 0);
  for (const row of state.returns) {
    let index = state.lineIds.indexOf(row.metadata?.sourceLine || "");
    if (index < 0 && !row.metadata?.sourceLine) {
      const matches = document.lines.flatMap((line, i) => line.pid === row.product_id ? [i] : []);
      if (matches.length === 1) index = matches[0];
    }
    if (index < 0 || document.lines[index].pid !== row.product_id || !Number.isFinite(Number(row.quantity)) || Number(row.quantity) <= 0)
      throw Error("An earlier return needs an exact original-line reconciliation.");
    const quantity = Number(row.quantity);
    let credit: { base: number; cgst: number; sgst: number; igst: number; other: number; total: number };
    if (row.tax_snapshot) {
      const tax = row.tax_snapshot;
      if ([tax.amount, tax.taxable, tax.cgst, tax.sgst, tax.igst, tax.roundOff].some(value => !Number.isFinite(Number(value))))
        throw Error("An earlier return's tax components need review.");
      credit = { base: Number(tax.taxable) / 100, cgst: Number(tax.cgst) / 100, sgst: Number(tax.sgst) / 100,
        igst: (Number(tax.igst) + Number(tax.utgst || 0)) / 100, other: Number(tax.roundOff) / 100, total: Number(tax.amount) / 100 };
    } else credit = purchaseReturnValue(original[index], returned[index], quantity);
    if (Math.abs(credit.total - Number(row.total_amount)) > 0.011 || Math.abs(credit.total - credit.base - credit.cgst - credit.sgst - credit.igst - credit.other) > 0.011)
      throw Error("An earlier return's credited amount needs reconciliation.");
    returned[index] += quantity;
    if (returned[index] > original[index].quantity + 0.000001) throw Error("Earlier returns exceed the invoiced quantity.");
    for (const key of ["base", "cgst", "sgst", "igst", "other", "total"] as const) remaining[index][key] -= credit[key];
  }
  const current = structuredClone(document);
  const adjustments = [...state.adjustments].sort((a, b) => a.revision - b.revision);
  for (const adjustment of adjustments) {
    const before = structuredClone(current);
    applyPurchaseAmount(current, adjustment.target, Number(adjustment.corrected_value));
    // Old guarded events could only precede a return. Recover their original
    // full-quantity delta without rewriting their immutable audit records.
    const deltas = adjustment.tax_snapshot?.lineDeltas || purchaseLineDeltas(before, current, document.lines.map(line => number(line.qty)));
    if (Math.abs(deltas.reduce((sum, delta) => sum + delta.total, 0) - Number(adjustment.total_delta)) > 0.011)
      throw Error("An earlier amount correction needs source-line reconciliation.");
    for (const delta of deltas) {
      const index = document.lines.findIndex(line => line.id === delta.documentLineId);
      if (index < 0) throw Error("An earlier correction's source line is unavailable.");
      for (const key of ["base", "cgst", "sgst", "igst", "other", "total"] as const) {
        if (!Number.isFinite(delta[key])) throw Error("An earlier correction's tax components need review.");
        remaining[index][key] += delta[key];
      }
    }
  }
  const quantities = original.map((basis, index) => Math.max(0, basis.quantity - returned[index]));
  if (remaining.some(basis => basis.total < -0.011 || basis.base < -0.011)) throw Error("The remaining financial basis needs reconciliation.");
  const bases: PurchaseCreditBasis[] = adjustments.length ? remaining.map((basis, index) => ({ ...basis, returnedQuantity: returned[index] })) : original;
  return { bases, quantities, returned, current, balance: financialCents(total + adjustments.reduce((sum, row) => sum + Number(row.total_delta), 0) - state.returns.reduce((sum, row) => sum + Number(row.total_amount), 0)) };
}
