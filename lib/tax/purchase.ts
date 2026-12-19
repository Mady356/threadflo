import type { TaxProfile } from "./classification";
import { calculateGst } from "./gst";

export const unreviewedItemTax = "Item Master tax classification needs review.";

export function purchaseTaxWarning(input: {
  profile?: TaxProfile; date: string; supplierGstin: string; placeOfSupply: string; supplierHsn: string;
  supplierRate?: number; quantity: number; unit: string; unitPrice: number; discountPercent?: number;
  reverseCharge?: boolean; adjusted?: boolean;
}) {
  const p = input.profile;
  if (!p || p.status !== "approved") return unreviewedItemTax;
  const hsn = input.supplierHsn.replace(/\s/g, "");
  if (!hsn) return "Supplier HSN is missing. Check the original invoice.";
  if (!p.hsn.startsWith(hsn) && !hsn.startsWith(p.hsn))
    return `Supplier HSN ${hsn} differs from reviewed HSN ${p.hsn}.`;
  if (Boolean(input.reverseCharge) !== (p.treatment === "reverse charge"))
    return "Supplier reverse-charge treatment differs from the reviewed classification.";
  if (input.supplierRate == null) return "Supplier GST rate is missing. Check the original invoice.";
  if (input.adjusted && p.rule === "apparel") return "Review the supplier’s per-piece value after invoice discounts and charges.";
  const result = calculateGst({
    transaction: "purchase", date: input.date, inclusive: false,
    sellerGstin: input.supplierGstin, placeOfSupply: input.placeOfSupply,
    lines: [{ id: "source", name: "Supplier line", quantity: input.quantity, unit: input.unit,
      unitPrice: input.unitPrice, discountPercent: input.discountPercent, profile: p }],
  });
  if (!result.snapshot) return "Verify the supplier GST details against the original invoice.";
  const rate = result.snapshot.lines[0].rate;
  return rate === input.supplierRate ? null : `Supplier GST ${input.supplierRate}% differs from the reviewed ${rate}% rate for this value.`;
}
