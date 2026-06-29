import type * as T from "@/lib/os-types";
import type { FinancialRecord, FinancialRecordStatus, FinancialRecordType } from "@/lib/os-foundation-types";

export function deriveFinancialRecordsFromStore(input: {
  businessId: string;
  purchases: T.PurchaseEntry[];
  purchaseLines: T.PurchaseLineItem[];
  jobs: T.ProductionJob[];
  jobReceiveRecords: T.JobReceiveRecord[];
  sales: T.SaleEntry[];
  saleLines: T.SaleLineItem[];
  discountRequests: T.DiscountRequest[];
  salesReturns: T.SalesReturn[];
  productId?: string | null;
}): FinancialRecord[] {
  const {
    businessId,
    purchases,
    purchaseLines,
    jobs,
    jobReceiveRecords,
    sales,
    saleLines,
    discountRequests,
    salesReturns,
    productId,
  } = input;

  const records: FinancialRecord[] = [];
  const now = new Date().toISOString();

  purchases.forEach((purchase) => {
    const lines = purchaseLines.filter((line) => line.purchase_entry_id === purchase.id && (!productId || line.product_id === productId || line.mapped_product_passport_id === productId));
    if (!lines.length && productId) return;
    records.push({
      id: `fin-pur-${purchase.id}`,
      business_id: businessId,
      record_type: "supplier_invoice",
      linked_supplier_id: purchase.supplier_id,
      linked_invoice_id: purchase.id,
      linked_product_passport_id: productId || lines[0]?.mapped_product_passport_id || lines[0]?.product_id || null,
      final_amount: purchase.total,
      currency: "INR",
      status: purchase.status === "confirmed" ? "approved" : purchase.status === "pending_review" ? "pending_approval" : "draft",
      created_by_user_id: purchase.created_by,
      created_at: purchase.created_at,
      updated_at: purchase.created_at,
      notes: purchase.invoice_number || null,
    });
  });

  jobs.forEach((job) => {
    if (productId && job.product_id !== productId) return;
    if (!Number(job.quoted_rate || 0) && !Number(job.agreed_rate || 0)) return;
    const status: FinancialRecordStatus = Number(job.agreed_rate || 0) > 0 ? "approved" : "pending_approval";
    records.push({
      id: `fin-job-${job.id}`,
      business_id: businessId,
      record_type: "worker_rate",
      linked_product_passport_id: job.product_id,
      linked_job_issue_id: null,
      quoted_amount: job.quoted_rate,
      agreed_amount: job.agreed_rate,
      approved_amount: job.agreed_rate,
      final_amount: job.agreed_rate || job.quoted_rate,
      currency: "INR",
      status,
      created_by_user_id: job.created_by,
      due_date: job.due_date || null,
      created_at: job.created_at,
      updated_at: job.completed_at || job.created_at,
    });
  });

  jobReceiveRecords.forEach((record) => {
    if (!Number(record.karigar_quoted_rate || 0) && !Number(record.owner_agreed_rate || 0)) return;
    records.push({
      id: `fin-jrr-${record.id}`,
      business_id: businessId,
      record_type: "worker_rate",
      linked_job_issue_id: record.issue_slip_id || null,
      quoted_amount: record.karigar_quoted_rate,
      agreed_amount: record.owner_agreed_rate,
      approved_amount: record.owner_agreed_rate,
      final_amount: record.owner_agreed_rate || record.karigar_quoted_rate,
      currency: "INR",
      status: Number(record.owner_agreed_rate || 0) > 0 ? "approved" : "pending_approval",
      approved_by_user_id: record.approved_by || null,
      created_at: record.created_at,
      updated_at: record.created_at,
    });
  });

  sales.forEach((sale) => {
    const lines = saleLines.filter((line) => line.sale_entry_id === sale.id && (!productId || line.product_id === productId));
    if (!lines.length && productId) return;
    records.push({
      id: `fin-sale-${sale.id}`,
      business_id: businessId,
      record_type: "sale",
      linked_sale_id: sale.id,
      linked_product_passport_id: productId || lines[0]?.product_id || null,
      final_amount: sale.total,
      currency: "INR",
      status: sale.status === "confirmed" ? "paid" : "draft",
      created_by_user_id: sale.salesperson_id,
      created_at: sale.created_at,
      updated_at: sale.created_at,
      paid_at: sale.status === "confirmed" ? sale.sale_date : null,
    });
  });

  discountRequests.forEach((request) => {
    if (productId && request.product_id !== productId) return;
    records.push({
      id: `fin-disc-${request.id}`,
      business_id: businessId,
      record_type: "discount",
      linked_product_passport_id: request.product_id,
      quoted_amount: request.original_price,
      agreed_amount: request.requested_price,
      final_amount: request.requested_price,
      currency: "INR",
      status: request.status === "approved" ? "approved" : request.status === "rejected" ? "cancelled" : "pending_approval",
      created_by_user_id: request.salesperson_id || null,
      approved_by_user_id: request.approved_by || null,
      created_at: request.created_at,
      updated_at: request.updated_at,
      notes: request.reason,
    });
  });

  salesReturns.forEach((row) => {
    if (productId && row.product_id !== productId) return;
    records.push({
      id: `fin-ret-${row.id}`,
      business_id: businessId,
      record_type: "refund",
      linked_product_passport_id: row.product_id,
      linked_sale_id: row.sale_id,
      final_amount: row.refund_amount,
      currency: "INR",
      status: row.status === "posted" ? "paid" : "due",
      created_at: row.created_at,
      updated_at: row.created_at,
      notes: row.reason,
    });
  });

  return records.sort((a, b) => b.updated_at.localeCompare(a.updated_at));
}

export function getFinancialRecordsForProduct(records: FinancialRecord[], productPassportId: string) {
  return records.filter((record) => record.linked_product_passport_id === productPassportId);
}

export function getFinancialRecordsForProfile(records: FinancialRecord[], profileId: string) {
  return records.filter((record) => record.linked_person_profile_id === profileId);
}

export function createFinancialRecordDraft(input: {
  businessId: string;
  recordType: FinancialRecordType;
  linkedProductPassportId?: string | null;
  linkedPersonProfileId?: string | null;
  linkedSupplierId?: string | null;
  linkedInvoiceId?: string | null;
  linkedJobIssueId?: string | null;
  linkedSaleId?: string | null;
  quotedAmount?: number | null;
  agreedAmount?: number | null;
  approvedAmount?: number | null;
  finalAmount?: number | null;
  status?: FinancialRecordStatus;
  createdByUserId?: string | null;
  notes?: string | null;
}): FinancialRecord {
  const created_at = new Date().toISOString();
  return {
    id: `fin-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    business_id: input.businessId,
    record_type: input.recordType,
    linked_product_passport_id: input.linkedProductPassportId || null,
    linked_person_profile_id: input.linkedPersonProfileId || null,
    linked_supplier_id: input.linkedSupplierId || null,
    linked_invoice_id: input.linkedInvoiceId || null,
    linked_job_issue_id: input.linkedJobIssueId || null,
    linked_sale_id: input.linkedSaleId || null,
    quoted_amount: input.quotedAmount ?? null,
    agreed_amount: input.agreedAmount ?? null,
    approved_amount: input.approvedAmount ?? null,
    final_amount: input.finalAmount ?? null,
    currency: "INR",
    status: input.status || "draft",
    created_by_user_id: input.createdByUserId || null,
    notes: input.notes || null,
    created_at,
    updated_at: created_at,
  };
}
