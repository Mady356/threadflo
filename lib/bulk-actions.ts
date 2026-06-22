import type * as T from "@/lib/os-types";

export type BulkModuleContext = "purchase" | "production" | "inventory" | "sales" | "visual_fingerprint";
export type BulkActionId =
  | "create_job_issue"
  | "link_invoice"
  | "print_labels"
  | "purchase_return"
  | "transfer"
  | "stock_check"
  | "receive_work"
  | "create_correction"
  | "print_issue_slip"
  | "sales_select_customer"
  | "sales_shortlist"
  | "sales_shown"
  | "sales_discount";

export type SelectedPassportForBulkAction = {
  product: T.Product;
  currentVersion?: T.ProductVersion | null;
  inventoryUnit?: T.InventoryUnit | null;
  activeJob?: T.ProductionJob | null;
  openQc?: boolean;
  hasSelectedCustomer?: boolean;
};

export type BulkActionDefinition = {
  id: BulkActionId;
  label: string;
  disabled?: boolean;
  disabledReason?: string;
};

export type BulkActionContextResult = {
  primaryActions: BulkActionDefinition[];
  secondaryActions: BulkActionDefinition[];
  disabledReasons: string[];
};

const issueableStages = new Set<string>(["raw_fabric", "dyed_fabric", "embroidered_fabric", "stitched_garment", "returned", "correction", "finished_good"]);

export function isPassportIssueable(item: SelectedPassportForBulkAction) {
  const stage = item.currentVersion?.stage || item.product.status;
  const quantity = item.currentVersion?.available_quantity ?? item.currentVersion?.quantity ?? item.inventoryUnit?.quantity ?? 0;
  if (item.product.status === "sold" || stage === "sold") return false;
  if (item.activeJob && !["completed", "cancelled", "returned"].includes(item.activeJob.status)) return false;
  if (quantity <= 0) return false;
  return issueableStages.has(stage) || ["in_stock", "draft", "returned", "qc_pending"].includes(item.product.status);
}

export function getBulkActionsForSelectedPassports({
  selectedPassports,
  moduleContext,
}: {
  selectedPassports: SelectedPassportForBulkAction[];
  moduleContext: BulkModuleContext;
  userRole?: string;
}): BulkActionContextResult {
  const selectedCount = selectedPassports.length;
  const invalidIssueCount = selectedPassports.filter((item) => !isPassportIssueable(item)).length;
  const issueDisabledReason = invalidIssueCount ? `${invalidIssueCount} selected item${invalidIssueCount === 1 ? " is" : "s are"} already in production, sold, or unavailable.` : undefined;
  const issueAction: BulkActionDefinition = {
    id: "create_job_issue",
    label: moduleContext === "purchase" ? "Create Job Issue" : "Create Issue Slip",
    disabled: Boolean(issueDisabledReason),
    disabledReason: issueDisabledReason,
  };

  if (!selectedCount) return { primaryActions: [], secondaryActions: [], disabledReasons: [] };

  if (moduleContext === "purchase") {
    return {
      primaryActions: [issueAction, { id: "link_invoice", label: "Link to Invoice" }, { id: "print_labels", label: "Print Labels" }],
      secondaryActions: [{ id: "purchase_return", label: "Add Purchase Return" }],
      disabledReasons: issueDisabledReason ? [issueDisabledReason] : [],
    };
  }

  if (moduleContext === "production") {
    const activeJobCount = selectedPassports.filter((item) => item.activeJob && !["completed", "cancelled"].includes(item.activeJob.status)).length;
    const qcCount = selectedPassports.filter((item) => item.openQc).length;
    return {
      primaryActions: [
        issueAction,
        ...(activeJobCount ? [{ id: "receive_work" as const, label: "Receive Work" }] : []),
        ...(qcCount ? [{ id: "create_correction" as const, label: "Create Correction" }] : []),
      ],
      secondaryActions: [{ id: "transfer", label: "Transfer" }, { id: "print_issue_slip", label: "Print Issue Slip" }],
      disabledReasons: issueDisabledReason ? [issueDisabledReason] : [],
    };
  }

  if (moduleContext === "inventory") {
    return {
      primaryActions: [{ id: "transfer", label: "Transfer" }, { id: "print_labels", label: "Print Barcodes" }],
      secondaryActions: [{ id: "stock_check", label: "Mark Stock Check" }],
      disabledReasons: [],
    };
  }

  if (moduleContext === "sales") {
    const hasCustomer = selectedPassports.some((item) => item.hasSelectedCustomer);
    return {
      primaryActions: hasCustomer
        ? [{ id: "sales_shortlist", label: "Add to Shortlist" }, { id: "sales_shown", label: "Mark Shown" }, { id: "sales_discount", label: "Request Discount" }]
        : [{ id: "sales_select_customer", label: "Select Customer" }],
      secondaryActions: [],
      disabledReasons: hasCustomer ? [] : ["Select a customer to shortlist, mark shown, or request discounts."],
    };
  }

  return { primaryActions: [], secondaryActions: [], disabledReasons: [] };
}
