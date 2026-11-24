/** Spelling aliases only. No conversion, missing-unit default or fabricated
 * quantity basis: metres and kilograms, or pcs and sets, remain different. */
export function quantityUnit(value: unknown): string {
  const v = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (["pc", "pcs", "piece", "pieces"].includes(v)) return "pcs";
  if (["m", "mtr", "metre", "metres", "meter", "meters"].includes(v))
    return "m";
  if (["kg", "kgs", "kilogram", "kilograms"].includes(v)) return "kg";
  if (["l", "lt", "ltr", "litre", "litres", "liter", "liters"].includes(v))
    return "l";
  if (["set", "sets"].includes(v)) return "set";
  return v;
}
export const sameQuantityUnit = (a: unknown, b: unknown) =>
  Boolean(quantityUnit(a) && quantityUnit(a) === quantityUnit(b));
