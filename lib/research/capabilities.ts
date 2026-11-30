import type { BusinessCapability, DatasetDescriptor, DeclaredDatasetCapability } from "./contract";

/**
 * Technical capability catalogue. It does not choose a source of truth.
 * A dataset omitted here is "not catalogued", not "unsupported".
 */
const CATALOG: Record<string, BusinessCapability[]> = {
  "shopify:orders": ["commerce.orders"],
  "shopify:products": ["commerce.catalog"],
  "shopify:variants": ["commerce.variants"],
  "shopify:inventory_levels": ["inventory.levels"],
  "shopify:customers": ["commerce.customers"],
  "shopify:order_fulfillments": ["fulfillment.orders"],
  "razorpay:payments": ["payments.transactions"],
  "razorpay:refunds": ["payments.refunds"],
  "razorpay:settlements": ["payments.settlements"],
  "shiprocket:orders": ["fulfillment.orders"],
  "shiprocket:shipments": ["logistics.tracking"],
  "delhivery:known_awb_tracking": ["logistics.tracking"],
  "meta.ads:campaigns": ["marketing.activity"],
  "meta.ads:adimages": ["documents.files"],
  "tally.bridge:vouchers": ["accounting.books"],
  "tally.bridge:items": ["commerce.catalog", "inventory.levels"],
  "tally.bridge:ledgers": ["accounting.books"],
  "zoho.books:invoices": ["accounting.books", "commerce.orders"],
  "zoho.books:bills": ["procurement.orders", "accounting.books"],
  "zoho.books:items": ["commerce.catalog"],
  "zoho.books:contacts": ["commerce.customers"],
  "file.upload:rows": ["documents.files"],
};

export function declaredTechnicalCapabilities(provider: string, datasetKey: string, descriptor?: Pick<DatasetDescriptor, "businessCapabilities">): DeclaredDatasetCapability[] {
  if (descriptor?.businessCapabilities?.length) return descriptor.businessCapabilities.map((cap) => ({ capability: cap.capability, support: "declared" as const }));
  const providerKey = provider.startsWith("zoho.books") ? "zoho.books" : provider.replace(/\.staging$/, "");
  const caps = CATALOG[`${providerKey}:${datasetKey}`] ?? [];
  return caps.map((capability) => ({ capability, support: "declared" as const }));
}

/** Limitations already stored on the dataset descriptor. Missing records are not deletions. */
export function syncLimitations(d: Pick<DatasetDescriptor, "history" | "incremental" | "deletion" | "consistency" | "pagination">) {
  return {
    historicalEnumeration: d.history.available,
    updatedSince: d.incremental.supported && d.incremental.kind === "updated_since",
    changeCursor: d.incremental.supported && d.incremental.kind === "change_cursor",
    deletionDetection: d.deletion.semantics === "tombstone" || d.deletion.semantics === "status_field",
    completePagination: d.pagination.reportsTotal,
    reliableSnapshot: d.consistency === "snapshot",
    absenceIsNotDeletion: true,
  };
}
