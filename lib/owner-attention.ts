import type * as T from "@/lib/os-types";
import type { OwnerAttentionItem, OwnerAttentionReason, OwnerAttentionSeverity } from "@/lib/os-foundation-types";

export type ProductAttentionInput = {
  businessId: string;
  productPassport: T.Product;
  productVersions?: T.ProductVersion[];
  purchaseLines?: T.PurchaseLineItem[];
  purchaseInvoices?: T.PurchaseEntry[];
  jobs?: T.ProductionJob[];
  jobIssues?: T.JobIssueSlip[];
  qcRecords?: T.QCRecord[];
  printQueue?: T.PrintQueueItem[];
  media?: T.ProductMedia[];
  visualFingerprint?: T.ProductVisualFingerprint | null;
  cartItems?: T.CustomerCartItem[];
  customerCarts?: T.CustomerCart[];
  discountRequests?: T.DiscountRequest[];
  alterationRequests?: T.AlterationRequest[];
  salesReturns?: T.SalesReturn[];
  supplierDocuments?: T.SupplierDocument[];
};

export type ProfileAttentionInput = {
  businessId: string;
  profile: T.PersonProfile;
  assignments?: T.PersonAssignment[];
  jobs?: T.ProductionJob[];
  jobIssues?: T.JobIssueSlip[];
};

export type BusinessAttentionInput = {
  businessId: string;
  products: T.Product[];
  productVersions: T.ProductVersion[];
  profiles: T.PersonProfile[];
  invoices: T.PurchaseEntry[];
  purchaseLines: T.PurchaseLineItem[];
  jobs: T.ProductionJob[];
  jobIssues: T.JobIssueSlip[];
  carts: T.CustomerCart[];
  cartItems: T.CustomerCartItem[];
  qcRecords: T.QCRecord[];
  printQueue: T.PrintQueueItem[];
  media: T.ProductMedia[];
  visualFingerprints: T.ProductVisualFingerprint[];
  discountRequests: T.DiscountRequest[];
  alterationRequests: T.AlterationRequest[];
  salesReturns: T.SalesReturn[];
  supplierDocuments: T.SupplierDocument[];
};

const CART_STALE_MS = 7 * 24 * 60 * 60 * 1000;

function attentionId(prefix: string, reason: string, linkedId?: string | null) {
  return `attn-${prefix}-${reason}-${linkedId || "general"}`;
}

function item(
  businessId: string,
  reason: OwnerAttentionReason,
  label: string,
  severity: OwnerAttentionSeverity,
  linked: Partial<OwnerAttentionItem>,
): OwnerAttentionItem {
  return {
    id: attentionId(
      linked.linked_product_passport_id || linked.linked_person_profile_id || "biz",
      reason,
      linked.linked_invoice_id || linked.linked_job_issue_id || linked.linked_cart_id || linked.linked_product_passport_id,
    ),
    business_id: businessId,
    reason,
    severity,
    label,
    status: "open",
    created_at: new Date().toISOString(),
    ...linked,
  };
}

export function getProductOwnerAttentionItems(input: ProductAttentionInput): OwnerAttentionItem[] {
  const {
    businessId,
    productPassport,
    productVersions = [],
    purchaseLines = [],
    purchaseInvoices = [],
    jobs = [],
    jobIssues = [],
    qcRecords = [],
    printQueue = [],
    media = [],
    visualFingerprint = null,
    cartItems = [],
    customerCarts = [],
    discountRequests = [],
    alterationRequests = [],
    salesReturns = [],
    supplierDocuments = [],
  } = input;

  const productId = productPassport.id;
  const items: OwnerAttentionItem[] = [];
  const currentVersion = [...productVersions].filter((v) => v.product_passport_id === productId).sort((a, b) => a.version_number - b.version_number).at(-1);

  if (!productPassport.business_product_code || productPassport.code_generation_status === "incomplete") {
    items.push(item(businessId, "business_code_incomplete", "Business product code is incomplete", "high", { linked_product_passport_id: productId }));
  }

  if (!productPassport.supplier_item_code) {
    items.push(item(businessId, "supplier_item_code_unmapped", "Supplier item code is not mapped", "normal", { linked_product_passport_id: productId }));
  }

  const barcodeValue = productPassport.barcode_value || productPassport.barcode || productPassport.business_product_code;
  const labelPrinted = printQueue.some((row) => row.document_type === "barcode_label" && row.document_id === productId && row.status === "printed");
  if (!barcodeValue || !labelPrinted) {
    items.push(item(businessId, "barcode_not_printed", "Barcode label has not been printed", "normal", { linked_product_passport_id: productId }));
  }

  if (!productPassport.current_location_id && !currentVersion?.location) {
    items.push(item(businessId, "location_missing", "Current location is missing", "high", { linked_product_passport_id: productId }));
  }

  purchaseLines
    .filter((line) => (line.mapped_product_passport_id === productId || line.product_id === productId) && ["unmapped", "needs_review"].includes(line.mapping_status || "unmapped"))
    .forEach((line) => {
      const invoice = purchaseInvoices.find((row) => row.id === line.purchase_entry_id);
      items.push(item(businessId, "invoice_line_unmapped", "Invoice line is not fully mapped", "high", {
        linked_product_passport_id: productId,
        linked_invoice_id: invoice?.id || line.purchase_entry_id,
      }));
    });

  const activeIssue = jobIssues.find((row) => row.product_id === productId);
  const activeJob = jobs.find((row) => row.product_id === productId && ["sent", "acknowledged", "in_progress", "correction_needed"].includes(row.status));
  const due = activeJob?.due_date || activeIssue?.expected_return_date;
  if (due && new Date(due).getTime() < Date.now() && activeJob && !["completed", "cancelled"].includes(activeJob.status)) {
    items.push(item(businessId, "production_overdue", "Production work is overdue", "urgent", {
      linked_product_passport_id: productId,
      linked_job_issue_id: activeIssue?.id || null,
    }));
  }

  const openQc = qcRecords.filter((row) => row.product_id === productId && row.resolution_status === "open");
  openQc.forEach((row) => {
    items.push(item(businessId, row.severity === "critical" || row.severity === "high" ? "qc_failed" : "qc_pending", "QC issue requires attention", "high", {
      linked_product_passport_id: productId,
      metadata: { qc_record_id: row.id },
    }));
  });

  jobs
    .filter((row) => row.product_id === productId && Number(row.quoted_rate || 0) > 0 && !Number(row.agreed_rate || 0))
    .forEach((row) => {
      items.push(item(businessId, "rate_pending_approval", "Worker rate requires approval", "normal", {
        linked_product_passport_id: productId,
        metadata: { job_id: row.id },
      }));
    });

  const approvedCatalogue = media.some((row) =>
    row.product_id === productId
    && (row.typed_media_type === "final_catalogue_photo" || row.catalogue_approved)
    && row.approval_status === "approved"
    && (row.customer_facing || row.catalogue_approved),
  );
  const readyForSale = currentVersion?.stage === "ready_for_sale" || ["ready_for_sale", "ready", "in_stock"].includes(productPassport.status);
  if (readyForSale && !approvedCatalogue) {
    items.push(item(businessId, "catalogue_photo_missing", "Catalogue photo is missing or not approved", "normal", { linked_product_passport_id: productId }));
  }

  if (visualFingerprint && ["not_started", "draft", "partial"].includes(visualFingerprint.design_completion_status)) {
    items.push(item(businessId, "visual_fingerprint_incomplete", "Visual Fingerprint is incomplete", "low", { linked_product_passport_id: productId }));
  }

  discountRequests
    .filter((row) => row.product_id === productId && row.status === "pending")
    .forEach((row) => {
      items.push(item(businessId, "discount_approval_requested", "Discount approval requested", "normal", {
        linked_product_passport_id: productId,
        metadata: { discount_request_id: row.id },
      }));
    });

  cartItems
    .filter((row) => row.product_passport_id === productId && row.status === "active")
    .forEach((row) => {
      const cart = customerCarts.find((entry) => entry.id === row.customer_cart_id && entry.status === "active");
      if (!cart) return;
      const age = Date.now() - new Date(row.created_at).getTime();
      if (age > CART_STALE_MS) {
        items.push(item(businessId, "in_cart_too_long", "Product has been in cart for a long time", "low", {
          linked_product_passport_id: productId,
          linked_cart_id: cart.id,
        }));
      }
    });

  salesReturns
    .filter((row) => row.product_id === productId && row.status === "draft")
    .forEach((row) => {
      items.push(item(businessId, "return_pending", "Return is pending processing", "normal", {
        linked_product_passport_id: productId,
        metadata: { sales_return_id: row.id },
      }));
    });

  alterationRequests
    .filter((row) => row.product_id === productId && !["completed", "cancelled"].includes(row.status))
    .forEach((row) => {
      items.push(item(businessId, "alteration_pending", "Alteration is pending", "normal", {
        linked_product_passport_id: productId,
        metadata: { alteration_request_id: row.id },
      }));
    });

  if (!supplierDocuments.some((row) => row.product_passport_id === productId)) {
    const hasPendingInvoice = purchaseLines.some((line) => line.mapped_product_passport_id === productId);
    if (!hasPendingInvoice && !productPassport.supplier_item_code) {
      items.push(item(businessId, "missing_documents", "Supplier documents are missing", "low", { linked_product_passport_id: productId }));
    }
  }

  return items;
}

export function getProfileOwnerAttentionItems(input: ProfileAttentionInput): OwnerAttentionItem[] {
  const { businessId, profile, assignments = [], jobs = [], jobIssues = [] } = input;
  const items: OwnerAttentionItem[] = [];
  const overdueAssignments = assignments.filter((row) =>
    row.person_profile_id === profile.id
    && row.status !== "completed"
    && row.due_date
    && new Date(row.due_date).getTime() < Date.now(),
  );
  overdueAssignments.forEach((row) => {
    items.push(item(businessId, "blocked_task", "Assigned work is overdue", "high", {
      linked_person_profile_id: profile.id,
      metadata: { assignment_id: row.id },
    }));
  });

  const openJobs = jobs.filter((job) => job.assigned_party_id === profile.linked_external_party_id && ["sent", "in_progress", "correction_needed"].includes(job.status));
  openJobs.forEach((job) => {
    if (job.due_date && new Date(job.due_date).getTime() < Date.now()) {
      items.push(item(businessId, "production_overdue", "Assigned production job is overdue", "urgent", {
        linked_person_profile_id: profile.id,
        metadata: { job_id: job.id },
      }));
    }
  });

  if (!openJobs.length && !overdueAssignments.length && profile.status === "active" && profile.role_category === "production_partner") {
    const hasIssue = jobIssues.some((issue) => issue.issued_to_party_id === profile.linked_external_party_id);
    if (hasIssue) {
      items.push(item(businessId, "qc_pending", "Open job issue requires follow-up", "normal", {
        linked_person_profile_id: profile.id,
      }));
    }
  }

  return items;
}

export function getBusinessOwnerAttentionItems(input: BusinessAttentionInput): OwnerAttentionItem[] {
  const productItems = input.products.flatMap((product) => getProductOwnerAttentionItems({
    businessId: input.businessId,
    productPassport: product,
    productVersions: input.productVersions.filter((version) => version.product_passport_id === product.id),
    purchaseLines: input.purchaseLines,
    purchaseInvoices: input.invoices,
    jobs: input.jobs,
    jobIssues: input.jobIssues,
    qcRecords: input.qcRecords,
    printQueue: input.printQueue,
    media: input.media,
    visualFingerprint: input.visualFingerprints.find((row) => row.product_passport_id === product.id) || null,
    cartItems: input.cartItems,
    customerCarts: input.carts,
    discountRequests: input.discountRequests,
    alterationRequests: input.alterationRequests,
    salesReturns: input.salesReturns,
    supplierDocuments: input.supplierDocuments,
  }));

  const profileItems = input.profiles.flatMap((profile) => getProfileOwnerAttentionItems({
    businessId: input.businessId,
    profile,
    jobs: input.jobs,
    jobIssues: input.jobIssues,
  }));

  return [...productItems, ...profileItems];
}

export function getPaymentOrRateOwnerAttentionItems(
  businessId: string,
  jobs: T.ProductionJob[],
  productId?: string | null,
): OwnerAttentionItem[] {
  return jobs
    .filter((job) => (!productId || job.product_id === productId) && Number(job.quoted_rate || 0) > 0 && !Number(job.agreed_rate || 0))
    .map((job) => item(businessId, "rate_pending_approval", "Worker rate requires approval", "normal", {
      linked_product_passport_id: job.product_id,
      metadata: { job_id: job.id, quoted_rate: job.quoted_rate },
    }));
}
