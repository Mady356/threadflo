import type { VoucherLine } from "./voucher-config";
/** A zero preset is a known price. Missing, negative and malformed presets are
 * not zero. Never infer selling prices from costs or a neighbouring receipt. */
export function knownSellingPrice(value: unknown): number | null {
  if (
    (typeof value !== "number" && typeof value !== "string") ||
    (typeof value === "string" && !value.trim())
  )
    return null;
  const amount = Number(value);
  return Number.isFinite(amount) &&
    amount >= 0 &&
    Math.abs(amount * 100 - Math.round(amount * 100)) < 1e-6
    ? amount
    : null;
}
export function receiptSellingPrice(
  stock: { selling_price?: unknown } | null | undefined,
  product: Record<string, any>,
  master?: Record<string, any>,
): number | null {
  // A real receipt is authoritative even when its preset is missing. A master
  // fallback is only a catalogue preview when there is no physical stock row.
  return stock
    ? knownSellingPrice(stock.selling_price)
    : knownSellingPrice(
        master?.gst_inclusive_retail_rate ??
          product.metadata?.gst_inclusive_retail_rate ??
          product.price,
      );
}
export function stockReceiptOrder(
  a: Record<string, any>,
  b: Record<string, any>,
) {
  const at = (u: Record<string, any>) =>
    String(u.received_date || u.created_at || "9999-12-31");
  return (
    at(a).localeCompare(at(b)) ||
    String(a.created_at || "").localeCompare(String(b.created_at || "")) ||
    String(a.id).localeCompare(String(b.id))
  );
}
export function bindReceiptPrice(
  line: VoucherLine,
  piece: { retailPreset?: number | null; wholesalePreset?: number | null },
): VoucherLine {
  // Older retained negotiated prices and explicit SO quotes are not silently
  // reclassified as automatic catalogue prices during a software upgrade.
  if (
    line.priceBinding !== "catalogue" ||
    line.priceOverridden === true ||
    line.sourceSalesOrderId
  )
    return line;
  const retail = knownSellingPrice(piece.retailPreset);
  const rate =
    line.pricingChannel === "Wholesale"
      ? (knownSellingPrice(piece.wholesalePreset) ?? retail)
      : retail;
  return {
    ...line,
    rate: rate ?? 0,
    priceKnown: rate !== null,
    presetRate: retail ?? undefined,
    priceOrigin:
      rate === null
        ? "Price pending"
        : line.pricingChannel === "Wholesale" &&
            knownSellingPrice(piece.wholesalePreset) !== null
          ? "Wholesale preset · GST included"
          : "Selected receipt preset · GST included",
  };
}
