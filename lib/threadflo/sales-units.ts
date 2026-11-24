/** Existing order/purchase/tax and typed garment-measurement vocabulary.
 * Classification never converts quantities or equates different measures. */
export function salesUnitKind(unit: unknown): "discrete" | "continuous" | null {
  if (typeof unit !== "string") return null;
  const value = unit.trim().toLowerCase();
  if (["pcs", "pc", "piece", "pieces", "no", "nos", "nos.", "set", "sets", "service"].includes(value)) return "discrete";
  if (["m", "mtr", "metre", "meter", "kg", "g", "l", "litre", "mm", "cm", "inch", "yard"].includes(value)) return "continuous";
  return null;
}
