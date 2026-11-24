import { calculate, number, type VoucherDocument } from "./voucher-config";
import { invoiceInterstate } from "./purchase-invoice";

export type PurchaseCreditBasis = {
  quantity: number;
  base: number;
  cgst: number;
  sgst: number;
  igst: number;
  other: number;
  total: number;
  hsn: string;
  rate: number;
  /** Components cover units kept at this verified financial revision. */
  returnedQuantity?: number;
};
const cents = (value: number) =>
  Math.round((value + Number.EPSILON) * 100) / 100;
/** Original verified invoice basis, not today's product price or a blended GST rate.
 * Invoice discounts and charges follow calculate()'s existing proportional rules.
 * Allocate original invoice cents across source lines before partial returns.
 */
export function purchaseCreditBases(
  document: VoucherDocument,
  recordedTotal: number,
): PurchaseCreditBasis[] {
  const t = calculate(document, invoiceInterstate(document));
  if (
    document.form !== "pe" ||
    !document.lines.length ||
    !Number.isFinite(t.net) ||
    Math.abs(t.net - recordedTotal) > 0.011 ||
    t.goodsTaxable < 0 ||
    (t.goodsTaxable === 0 && (t.net !== 0 || t.charges !== 0 || t.overallDiscount !== 0))
  )
    throw Error("The original invoice financial basis needs review.");
  const interstate = invoiceInterstate(document),
    discountRatio = t.goodsTaxable ? t.overallDiscount / t.goodsTaxable : 0;
  const feeBase =
    number(document.h.freight) +
    number(document.h.packing) +
    number(document.h.other_ch);
  const feeTax =
    t.chargeTax +
    (t.goodsTaxable ? t.overallDiscount *
      (t.lines.reduce((sum, line) => sum + line.tax, 0) / t.goodsTaxable) : 0);
  const other = t.net - t.taxable - t.cgst - t.sgst - t.igst;
  const raw = t.lines.map((line) => {
    const source = document.lines.find((row) => row.id === line.id)!;
    if (
      !Number.isFinite(Number(source.gst)) ||
      source.gst === "" ||
      source.gst === undefined ||
      !String(source.hsn || "").trim() ||
      !Number.isFinite(Number(source.qty)) ||
      number(source.qty) <= 0
    )
      throw Error("The original line HSN, GST and quantities need review.");
    const weight = t.goodsTaxable ? line.taxable / t.goodsTaxable : 0,
      base = line.taxable * (1 - discountRatio) + feeBase * weight,
      tax = line.tax * (1 - discountRatio) + feeTax * weight;
    if (base < 0 || tax < 0)
      throw Error("The original invoice adjustments need review.");
    return {
      quantity: number(source.qty),
      base,
      cgst: interstate ? 0 : tax / 2,
      sgst: interstate ? 0 : tax / 2,
      igst: interstate ? tax : 0,
      other: other * weight,
      total: base + tax + other * weight,
      hsn: String(source.hsn),
      rate: number(source.gst),
    };
  });
  const cumulative = { base: 0, cgst: 0, sgst: 0, igst: 0, total: 0 }, issued = { ...cumulative };
  return raw.map(basis => {
    const allocated = { ...basis };
    for (const key of ["base", "cgst", "sgst", "igst", "total"] as const) {
      cumulative[key] += basis[key];
      const rounded = cents(cumulative[key]);
      allocated[key] = cents(rounded - issued[key]); issued[key] = rounded;
    }
    allocated.other = cents(allocated.total - allocated.base - allocated.cgst - allocated.sgst - allocated.igst);
    return allocated;
  });
}
/** Cumulative rounding makes split/retried returns sum to the original cents. */
export function purchaseReturnValue(
  basis: PurchaseCreditBasis,
  alreadyReturned: number,
  quantity: number,
) {
  if (
    !Number.isFinite(quantity) ||
    quantity <= 0 ||
    alreadyReturned < 0 ||
    alreadyReturned + quantity > basis.quantity + 0.000001
  )
    throw Error("Return exceeds the original outstanding quantity.");
  const offset = basis.returnedQuantity || 0, outstanding = basis.quantity - offset;
  if (outstanding <= 0 || alreadyReturned < offset) throw Error("The return financial basis changed. Reload the original purchase.");
  const part = (value: number) =>
    cents((value * (alreadyReturned - offset + quantity)) / outstanding) -
    cents((value * (alreadyReturned - offset)) / outstanding);
  const base = cents(part(basis.base)),
    cgst = cents(part(basis.cgst)),
    sgst = cents(part(basis.sgst)),
    igst = cents(part(basis.igst)),
    total = cents(part(basis.total)),
    other = cents(total - base - cgst - sgst - igst);
  return {
    base,
    cgst,
    sgst,
    igst,
    total,
    other,
    hsn: basis.hsn,
    rate: basis.rate,
  };
}
