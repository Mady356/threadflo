/**
 * Controlled localStorage → Supabase import helpers.
 * Never auto-imports synthetic demo into a real merchant account.
 */
import type { TemporaryLocalData } from "@/services/data/temporaryLocalDataStore";

export type LocalImportPreview = {
  storageKey: string;
  recordCounts: Record<string, number>;
  businessGroupId: string | null;
  businessGroupName: string | null;
  isDemo: boolean;
  duplicateHints: string[];
  exportPayload: TemporaryLocalData | null;
};

export function previewLocalOperationalData(raw: TemporaryLocalData | null): LocalImportPreview {
  if (!raw) {
    return {
      storageKey: "satvaseekr_os_local_data_v1",
      recordCounts: {},
      businessGroupId: null,
      businessGroupName: null,
      isDemo: false,
      duplicateHints: [],
      exportPayload: null,
    };
  }

  const counts: Record<string, number> = {
    products: raw.products?.length || 0,
    inventoryUnits: raw.inventoryUnits?.length || 0,
    movements: raw.movements?.length || 0,
    purchases: raw.purchases?.length || 0,
    purchaseLines: raw.purchaseLines?.length || 0,
    saleEntries: raw.saleEntries?.length || 0,
    saleLines: raw.saleLines?.length || 0,
    jobs: raw.jobs?.length || 0,
    jobIssueSlips: raw.jobIssueSlips?.length || 0,
    jobReceiveRecords: raw.jobReceiveRecords?.length || 0,
    purchaseReturns: raw.purchaseReturns?.length || 0,
    salesReturns: raw.salesReturns?.length || 0,
    parties: raw.parties?.length || 0,
    locations: raw.locations?.length || 0,
    accounting: raw.accounting?.length || 0,
  };

  const invoiceKeys = new Set<string>();
  const duplicateHints: string[] = [];
  for (const purchase of raw.purchases || []) {
    const key = `${purchase.supplier_id}::${String(purchase.invoice_number || "").trim().toLowerCase()}`;
    if (purchase.invoice_number && invoiceKeys.has(key)) {
      duplicateHints.push(`Duplicate local invoice ${purchase.invoice_number} for supplier ${purchase.supplier_id}`);
    }
    invoiceKeys.add(key);
  }

  return {
    storageKey: "satvaseekr_os_local_data_v1",
    recordCounts: counts,
    businessGroupId: raw.businessGroup?.id || null,
    businessGroupName: raw.businessGroup?.name || null,
    isDemo: Boolean(raw.businessGroup?.is_demo || raw.isSyntheticDemo),
    duplicateHints,
    exportPayload: raw,
  };
}

export function buildLocalBackupBlob(data: TemporaryLocalData) {
  return new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
}
