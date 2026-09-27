/**
 * Tenant scoping for operational snapshots.
 * Child rows are kept only when their parent id belongs to the caller's business.
 * Orphaned job receipts are dropped. A full page means the snapshot may be incomplete.
 */

export type SnapshotRow = Record<string, unknown>;

export type ScopedSnapshot = {
  purchaseLines: SnapshotRow[];
  saleLines: SnapshotRow[];
  jobIssueSlips: SnapshotRow[];
  jobReceiveRecords: SnapshotRow[];
  purchaseReturns: SnapshotRow[];
};

export function scopeOperationalRows(input: {
  purchaseIds: Set<string>;
  saleIds: Set<string>;
  jobIds: Set<string>;
  purchaseLines: SnapshotRow[];
  saleLines: SnapshotRow[];
  jobIssueSlips: SnapshotRow[];
  jobReceiveRecords: SnapshotRow[];
  purchaseReturns: SnapshotRow[];
}): ScopedSnapshot {
  return {
    purchaseLines: input.purchaseLines.filter((line) => input.purchaseIds.has(String(line.purchase_entry_id || ""))),
    saleLines: input.saleLines.filter((line) => input.saleIds.has(String(line.sale_entry_id || ""))),
    jobIssueSlips: input.jobIssueSlips.filter((slip) => input.jobIds.has(String(slip.job_id || ""))),
    jobReceiveRecords: input.jobReceiveRecords.filter((record) => {
      const jobId = record.job_id == null ? "" : String(record.job_id);
      return jobId.length > 0 && input.jobIds.has(jobId);
    }),
    purchaseReturns: input.purchaseReturns.filter((row) => input.purchaseIds.has(String(row.purchase_entry_id || ""))),
  };
}

export function limitsHit(counts: Array<{ name: string; rows: number; limit: number }>) {
  return counts.filter((item) => item.rows >= item.limit).map((item) => item.name);
}
