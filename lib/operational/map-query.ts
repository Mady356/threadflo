/**
 * Map Postgres/Supabase snake_case operational rows to UI TemporaryLocalData shapes.
 */
import type { TemporaryLocalData } from "@/services/data/temporaryLocalDataStore";

function snakeToCamelKey(key: string) {
  return key.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
}

export function keysToCamel<T = unknown>(value: unknown): T {
  if (Array.isArray(value)) return value.map((item) => keysToCamel(item)) as T;
  if (value && typeof value === "object" && !(value instanceof Date)) {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([k, v]) => [snakeToCamelKey(k), keysToCamel(v)]),
    ) as T;
  }
  return value as T;
}

/** Inventory unit status: SQL uses in_transit; UI uses transferred. */
function mapUnitStatus(status: unknown): string {
  const s = String(status || "");
  if (s === "in_transit") return "transferred";
  return s;
}

function mapInventoryUnit(row: Record<string, unknown>) {
  const camel = keysToCamel<Record<string, unknown>>(row);
  return {
    ...camel,
    status: mapUnitStatus(camel.status),
  };
}

function mapMovement(row: Record<string, unknown>) {
  const camel = keysToCamel<Record<string, unknown>>(row);
  return {
    ...camel,
    // UI historically used related_document_id
    related_document_id: camel.relatedDocumentId ?? camel.related_entity_id ?? camel.relatedEntityId ?? null,
  };
}

/** Prefer snake_case field names that match os-types (UI keeps snake_case). */
export function preserveSnakeCaseRows(rows: unknown[]): Record<string, unknown>[] {
  return (rows || []).map((row) => {
    if (!row || typeof row !== "object") return {};
    return { ...(row as Record<string, unknown>) };
  });
}

export function mapOperationalQueryToLocalData(raw: Record<string, unknown>): TemporaryLocalData {
  const products = preserveSnakeCaseRows((raw.products as unknown[]) || []).map(row => {
    const metadata = row.metadata && typeof row.metadata === 'object' ? row.metadata as Record<string, unknown> : {};
    return {...row, identity_version:metadata.identity_version,canonical_product_id:metadata.canonical_product_id,colour:metadata.colour, business_product_code: row.business_product_code ?? metadata.business_product_code,
      supplier_item_code: row.supplier_item_code ?? metadata.supplier_item_code};
  });
  const inventoryUnits = ((raw.inventoryUnits as unknown[]) || []).map((u) => {
    const row = u as Record<string, unknown>;
    return {
      ...row,
      status: mapUnitStatus(row.status),
    };
  });
  const movements = ((raw.movements as unknown[]) || []).map((m) => {
    const row = { ...(m as Record<string, unknown>) };
    return {
      ...row,
      related_document_id: row.related_document_id ?? row.related_entity_id ?? null,
    };
  }) as Record<string, unknown>[];
  const purchases = preserveSnakeCaseRows((raw.purchases as unknown[]) || []);
  const purchaseLines = preserveSnakeCaseRows((raw.purchaseLines as unknown[]) || []);
  const saleEntries = preserveSnakeCaseRows((raw.saleEntries as unknown[]) || []);
  const saleLines = preserveSnakeCaseRows((raw.saleLines as unknown[]) || []);
  const purchaseReturns = preserveSnakeCaseRows((raw.purchaseReturns as unknown[]) || []);
  const jobs = preserveSnakeCaseRows((raw.jobs as unknown[]) || []);
  const jobIssueSlips = preserveSnakeCaseRows((raw.jobIssueSlips as unknown[]) || []);
  const jobReceiveRecords = preserveSnakeCaseRows((raw.jobReceiveRecords as unknown[]) || []);
  const locations = preserveSnakeCaseRows((raw.locations as unknown[]) || []);
  const parties = preserveSnakeCaseRows((raw.parties as unknown[]) || []);
  const companyEntities = preserveSnakeCaseRows((raw.companyEntities as unknown[]) || []);
  const accounting = preserveSnakeCaseRows((raw.accounting as unknown[]) || []);
  const media = preserveSnakeCaseRows((raw.media as unknown[]) || []);

  // Synthesize sales returns from accounting rows (canonical) or return movements.
  const accountingRows = preserveSnakeCaseRows((raw.accounting as unknown[]) || []);
  const salesReturnsFromAccounting = accountingRows
    .filter((a) => String(a.related_entity_type || "") === "sales_return")
    .map((a) => {
      const gst = (a.gst_fields && typeof a.gst_fields === "object" ? a.gst_fields : {}) as Record<string, unknown>;
      return {
        id: String(a.related_entity_id || a.id),
        sale_id: String(gst.original_sale_id || ""),
        product_id: String(gst.product_id || ""),
        customer_id: null,
        reason: String(gst.reason || "Sales return"),
        condition: "resellable",
        refund_amount: Number(a.amount || 0),
        quantity: Number(gst.quantity || 0),
        status: "posted",
        source_media_id: null,
        accounting_id: String(a.id),
        created_at: String(a.created_at || new Date().toISOString()),
      };
    });
  const salesReturnsFromMovements = movements
    .filter((m) => m.movement_type === "return" && String(m.related_entity_type || "") === "sales_return")
    .map((m) => ({
      id: String(m.related_entity_id || m.id),
      sale_id: "",
      product_id: String(m.product_id || ""),
      customer_id: null,
      reason: String(m.reason || "Sales return"),
      condition: "resellable",
      refund_amount: 0,
      quantity: Number(m.quantity || 0),
      status: "posted",
      source_media_id: null,
      created_at: String(m.created_at || new Date().toISOString()),
    }));
  const salesReturnsExplicit = preserveSnakeCaseRows((raw.salesReturns as unknown[]) || []);
  const salesReturns = salesReturnsExplicit.length
    ? salesReturnsExplicit
    : salesReturnsFromAccounting.length
      ? salesReturnsFromAccounting
      : salesReturnsFromMovements;

  return {
    products: products as TemporaryLocalData["products"],
    inventoryUnits: inventoryUnits as TemporaryLocalData["inventoryUnits"],
    movements: movements as TemporaryLocalData["movements"],
    purchases: purchases as TemporaryLocalData["purchases"],
    purchaseLines: purchaseLines as TemporaryLocalData["purchaseLines"],
    saleEntries: saleEntries as TemporaryLocalData["saleEntries"],
    saleLines: saleLines as TemporaryLocalData["saleLines"],
    salesReturns: salesReturns as TemporaryLocalData["salesReturns"],
    purchaseReturns: purchaseReturns as TemporaryLocalData["purchaseReturns"],
    jobs: jobs as TemporaryLocalData["jobs"],
    jobIssueSlips: jobIssueSlips as TemporaryLocalData["jobIssueSlips"],
    jobReceiveRecords: jobReceiveRecords as TemporaryLocalData["jobReceiveRecords"],
    locations: locations as TemporaryLocalData["locations"],
    parties: parties as TemporaryLocalData["parties"],
    companyEntities: companyEntities as TemporaryLocalData["companyEntities"],
    accounting: accounting as TemporaryLocalData["accounting"],
    media: media as TemporaryLocalData["media"],
  };
}

// silence unused helpers when tree-shaken poorly
void mapInventoryUnit;
void mapMovement;
