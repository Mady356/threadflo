/** Explicit Sales DTO. Never serialize a raw Product row or its metadata:
 * inventory ingestion stores supplier costs and worker details there. */
export function salesPublicProduct(row: Record<string, any>) {
  const keys = [
    "id",
    "title",
    "category",
    "item_master_id",
    "business_product_code",
    "internal_code",
    "sku",
    "barcode_value",
    "barcode",
    "colour",
    "color",
    "size",
    "fabric",
    "occasion",
    "status",
    "price",
    "wholesale_rate",
    "current_entity_id",
    "piece_serial",
  ] as const;
  const metadata = row.metadata || {};
  return {
    ...Object.fromEntries(
      keys
        .filter((key) => row[key] !== undefined)
        .map((key) => [key, row[key]]),
    ),
    metadata: Object.fromEntries(
      ["unit", "piece_serial", "gst_inclusive_retail_rate"]
        .filter((key) => metadata[key] !== undefined)
        .map((key) => [key, metadata[key]]),
    ),
  };
}
