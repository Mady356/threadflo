/** Read compatibility only. Never derive a variant from a barcode/name/colour. */
export type StockIdentity = {
  kind: "legacy_serial" | "legacy_lot" | "variant_quantity";
  stockId: string;
  variantId: string | null;
  barcode: string | null;
};
export function readStockIdentity(row: { id: string; barcode?: string | null; variant_id?: string | null; metadata?: Record<string, unknown> | null }): StockIdentity {
  const metadata = row.metadata || {};
  // A reviewed future variant link must not erase historical serial semantics.
  const variant = typeof row.variant_id === "string" && row.variant_id.trim() ? row.variant_id : null;
  return {
    kind: String(metadata.physicalIdentityVersion) === "1" ? "legacy_serial" : variant ? "variant_quantity" : "legacy_lot",
    stockId: row.id,
    variantId: variant,
    barcode: row.barcode || null,
  };
}
