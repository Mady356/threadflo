/**
 * Satvaseekr OS next-action engine.
 * Computes the suggested next action for a scanned/searched product, plus other
 * valid actions, disabled actions with reasons, and missing-data exceptions.
 * Action visibility requires: user function access + product state validity + implemented form.
 */

import type { FunctionKey } from "@/lib/function-access";
import type * as T from "@/lib/os-types";

export type ProductOSContext = "warehouse" | "production" | "purchase" | "sales" | "general";

export type ProductOSAction = {
  key: string;
  label: string;
  href: string;
  functionKey: FunctionKey;
  targetForm?: string | null;
};

export type DisabledProductOSAction = {
  action: Omit<ProductOSAction, "href">;
  reason: string;
};

export type SuggestedProductActionResult = {
  suggestedAction: ProductOSAction | null;
  reason: string;
  targetForm: string | null;
  targetHref: string | null;
  otherAllowedActions: ProductOSAction[];
  disabledActionsWithReasons: DisabledProductOSAction[];
  exceptions: string[];
  context: ProductOSContext;
};

export type ProductOSRelatedRecords = {
  productVersions: T.ProductVersion[];
  inventoryUnits: T.InventoryUnit[];
  movements: T.InventoryMovement[];
  jobs: T.ProductionJob[];
  jobIssueSlips: T.JobIssueSlip[];
  qcRecords: T.QCRecord[];
  customerCarts: T.CustomerCart[];
  customerCartItems: T.CustomerCartItem[];
  media: T.ProductMedia[];
  printQueue: T.PrintQueueItem[];
  parties: T.ExternalParty[];
  locations: T.InventoryLocation[];
  purchaseLines: T.PurchaseLineItem[];
};

export type ProductOSState = {
  hasBarcode: boolean;
  labelPrinted: boolean;
  hasStock: boolean;
  hasAnyUnit: boolean;
  hasLocation: boolean;
  locationName: string | null;
  activeIssueSlip: T.JobIssueSlip | null;
  activeJob: T.ProductionJob | null;
  activeJobPartyName: string | null;
  jobAwaitingQc: boolean;
  openQc: boolean;
  issueable: boolean;
  saleReady: boolean;
  inActiveCart: boolean;
  hasApprovedCataloguePhoto: boolean;
  hasSellingPrice: boolean;
  itemMasterIncomplete: boolean;
  itemMasterMissing: string[];
  hasInvoiceLink: boolean;
  isSold: boolean;
};

export function deriveProductOSState(
  product: T.Product,
  itemMaster: T.ItemMaster | null,
  records: ProductOSRelatedRecords,
): ProductOSState {
  const versions = records.productVersions
    .filter((row) => row.product_passport_id === product.id)
    .sort((a, b) => a.version_number - b.version_number);
  const version = versions.at(-1) || null;
  const units = records.inventoryUnits.filter((row) => row.product_id === product.id);
  const liveUnits = units.filter((row) => !["sold", "written_off"].includes(row.status));
  const hasStock = liveUnits.some((row) => row.quantity > 0);
  const productJobs = records.jobs.filter((row) => row.product_id === product.id);
  const activeJob = productJobs.find((row) => ["sent", "acknowledged", "in_progress"].includes(row.status)) || null;
  const jobAwaitingQc = productJobs.some((row) => ["returned", "correction_needed"].includes(row.status));
  const activeIssueSlip = records.jobIssueSlips.find((slip) => {
    if (slip.product_id !== product.id) return false;
    const job = records.jobs.find((row) => row.id === slip.job_id);
    return !job || !["completed", "cancelled"].includes(job.status);
  }) || null;
  const activeJobParty = activeJob ? records.parties.find((party) => party.id === activeJob.assigned_party_id) : null;
  const openQc = records.qcRecords.some((row) => row.product_id === product.id && row.resolution_status === "open");
  const locationId = version?.location || product.current_location_id || liveUnits[0]?.location_id || null;
  const location = locationId ? records.locations.find((row) => row.id === locationId) || null : null;
  const stage = version?.stage || product.status;
  const isSold = stage === "sold" || product.status === "sold";
  const saleReady = ["finished_good", "ready_for_sale"].includes(String(stage)) && !isSold && hasStock;
  const issueable = ["raw_fabric", "dyed_fabric", "embroidered_fabric", "correction"].includes(String(stage)) && !activeJob && hasStock;
  const activeCartIds = new Set(records.customerCarts.filter((cart) => cart.status === "active").map((cart) => cart.id));
  const inActiveCart = records.customerCartItems.some((item) => item.product_passport_id === product.id && item.status === "active" && activeCartIds.has(item.customer_cart_id));
  const productMedia = records.media.filter((row) => row.product_id === product.id);
  const hasApprovedCataloguePhoto = productMedia.some((row) => (row.typed_media_type === "final_catalogue_photo" || row.catalogue_approved) && row.approval_status !== "rejected");
  const hasSellingPrice = units.some((row) => Number(row.selling_price || 0) > 0);
  const hasInvoiceLink = records.purchaseLines.some((row) => row.product_id === product.id || row.mapped_product_passport_id === product.id);

  const itemMasterMissing: string[] = [];
  if (!product.supplier_item_code && !itemMaster?.supplier_item_code) itemMasterMissing.push("Supplier item code");
  if (!itemMaster?.hsn_sac) itemMasterMissing.push("HSN/SAC");
  if (!itemMaster) itemMasterMissing.push("Item Master record");

  return {
    hasBarcode: Boolean(product.business_product_code || product.barcode_value || product.barcode),
    labelPrinted: records.printQueue.some((row) => row.document_id === product.id && row.status === "printed"),
    hasStock,
    hasAnyUnit: units.length > 0,
    hasLocation: Boolean(location),
    locationName: location?.name || null,
    activeIssueSlip,
    activeJob,
    activeJobPartyName: activeJobParty?.name || null,
    jobAwaitingQc,
    openQc,
    issueable,
    saleReady,
    inActiveCart,
    hasApprovedCataloguePhoto,
    hasSellingPrice,
    itemMasterIncomplete: itemMasterMissing.length > 0,
    itemMasterMissing,
    hasInvoiceLink,
    isSold,
  };
}

export function contextForRole(role: string): ProductOSContext {
  if (["inventory", "warehouse"].includes(role)) return "warehouse";
  if (role === "production") return "production";
  if (role === "purchase") return "purchase";
  if (["sales", "salesperson"].includes(role)) return "sales";
  return "general";
}

type Candidate = ProductOSAction & { valid: boolean; invalidReason: string; suggestReason: string; priority: number };

export function computeSuggestedProductAction({
  productPassport,
  itemMaster,
  relatedRecords,
  functionAccess,
  context = "general",
}: {
  productPassport: T.Product;
  itemMaster: T.ItemMaster | null;
  relatedRecords: ProductOSRelatedRecords;
  functionAccess: FunctionKey[];
  context?: ProductOSContext;
}): SuggestedProductActionResult {
  const state = deriveProductOSState(productPassport, itemMaster, relatedRecords);
  const allowed = new Set(functionAccess);
  const productId = productPassport.id;
  const itemMasterHref = itemMaster ? `/inventory/items/${itemMaster.id}` : `/inventory?tab=item-master`;

  // Context boost: actions belonging to the worker's own module rank first when several are valid.
  const boost = (module: ProductOSContext, base: number) => (context === module ? base - 100 : base);

  const candidates: Candidate[] = [
    {
      key: "receive_work", label: "Receive Work", functionKey: "receive_work", targetForm: "job_receive",
      href: `/production/job-receive${state.activeIssueSlip ? `?issue=${state.activeIssueSlip.id}` : `?product=${productId}`}`,
      valid: Boolean(state.activeJob || state.activeIssueSlip),
      invalidReason: "No active job issue exists for this product.",
      suggestReason: state.activeJobPartyName
        ? `Product is currently issued to ${state.activeJobPartyName}${state.activeIssueSlip ? ` under ${state.activeIssueSlip.slip_number}` : ""}.`
        : "Product is issued to production and can be received back.",
      priority: boost("production", 10),
    },
    {
      key: "qc_check", label: "QC Check", functionKey: "qc_check", targetForm: "qc_check",
      href: `/production/qc-correction?product=${productId}`,
      valid: state.jobAwaitingQc || state.openQc,
      invalidReason: "QC applies only after work has been received or when a QC issue is open.",
      suggestReason: state.openQc ? "An open QC issue needs resolution." : "Received work is pending a QC decision.",
      priority: boost("production", 20),
    },
    {
      key: "create_correction", label: "Create Correction", functionKey: "create_correction", targetForm: "qc_check",
      href: `/production/qc-correction?product=${productId}`,
      valid: state.openQc,
      invalidReason: "Corrections need an open QC issue.",
      suggestReason: "An open QC issue can be sent for correction/rework.",
      priority: boost("production", 25),
    },
    {
      key: "complete_item_master", label: "Complete Item Master", functionKey: "item_master_edit", targetForm: "item_master_edit",
      href: itemMasterHref,
      valid: state.itemMasterIncomplete,
      invalidReason: "Item Master is already complete for this product.",
      suggestReason: `${state.itemMasterMissing[0] || "Item Master data"} is missing.`,
      priority: boost("purchase", 30),
    },
    {
      key: "map_supplier_item", label: "Map Supplier Item", functionKey: "supplier_item_mapping", targetForm: "item_master_edit",
      href: itemMasterHref,
      valid: !productPassport.supplier_item_code,
      invalidReason: "Supplier item code is already mapped.",
      suggestReason: "Supplier item code is not mapped yet.",
      priority: boost("purchase", 35),
    },
    {
      key: "link_invoice", label: "Link Invoice", functionKey: "review_invoice", targetForm: "invoice_review",
      href: `/products/${productId}?tab=purchase&purchaseAction=link`,
      valid: !state.hasInvoiceLink,
      invalidReason: "This product is already linked to a purchase invoice.",
      suggestReason: "No supplier invoice is linked to this product yet.",
      priority: boost("purchase", 40),
    },
    {
      key: "print_barcode", label: "Print Barcode", functionKey: "print_barcode", targetForm: "barcode_printing",
      href: `/print/barcode/${productId}`,
      valid: !state.labelPrinted,
      invalidReason: "A barcode label has already been printed for this product.",
      suggestReason: state.hasBarcode ? "Product has no printed barcode label yet." : "Product needs a barcode and label.",
      priority: boost("warehouse", state.hasBarcode ? 45 : 32),
    },
    {
      key: "inward_stock", label: "Inward Stock", functionKey: "inward_stock", targetForm: "inward_stock",
      href: `/inventory?product=${productId}`,
      valid: !state.hasAnyUnit,
      invalidReason: "Stock has already been inwarded for this product.",
      suggestReason: "No stock has been recorded for this product yet.",
      priority: boost("warehouse", 38),
    },
    {
      key: "godown_transfer", label: "Godown Transfer", functionKey: "godown_transfer", targetForm: "godown_transfer",
      href: `/production/godown-transfer?product=${productId}`,
      valid: state.hasStock,
      invalidReason: "No available stock to transfer.",
      suggestReason: state.hasLocation ? `Stock is at ${state.locationName}.` : "Assign a godown/location for this stock.",
      priority: boost("warehouse", state.hasLocation ? 60 : 42),
    },
    {
      key: "stock_verification", label: "Stock Verification", functionKey: "stock_verification", targetForm: "stock_verification",
      href: `/inventory?product=${productId}`,
      valid: state.hasStock,
      invalidReason: "No stock is recorded, so there is nothing to verify.",
      suggestReason: "Physical stock can be verified against records.",
      priority: boost("warehouse", 65),
    },
    {
      key: "mark_location_missing", label: "Mark Location Missing", functionKey: "mark_location_missing", targetForm: null,
      href: `/inventory?product=${productId}`,
      valid: state.hasStock && !state.hasLocation,
      invalidReason: "Location is known for this product.",
      suggestReason: "Stock exists but has no recorded location.",
      priority: boost("warehouse", 44),
    },
    {
      key: "create_job_issue", label: "Create Job Issue", functionKey: "create_job_issue", targetForm: "job_issue",
      href: `/production/job-issue?product=${productId}`,
      valid: state.issueable,
      invalidReason: state.activeJob ? "Product is already issued to a worker." : "Product state does not allow issuing to production.",
      suggestReason: "Product is ready to be issued for production work.",
      priority: boost("production", 46),
    },
    {
      key: "assign_external_worker", label: "Assign External Worker", functionKey: "assign_external_worker", targetForm: "job_issue",
      href: `/production/job-issue?product=${productId}`,
      valid: state.issueable,
      invalidReason: "Product cannot be issued to production in its current state.",
      suggestReason: "Assign this product to a karigar, dyer, or other external worker.",
      priority: boost("production", 48),
    },
    {
      key: "view_issue_slip", label: "View Issue Slip", functionKey: "print_issue_slip", targetForm: null,
      href: state.activeIssueSlip ? `/print/job-issue/${state.activeIssueSlip.id}` : `/production`,
      valid: Boolean(state.activeIssueSlip),
      invalidReason: "No active issue slip for this product.",
      suggestReason: "Open the issue slip for the active job.",
      priority: boost("production", 55),
    },
    {
      key: "upload_job_photo", label: "Upload Job Photo", functionKey: "upload_job_photo", targetForm: null,
      href: `/products/${productId}?tab=production`,
      valid: Boolean(state.activeJob || state.jobAwaitingQc),
      invalidReason: "No active production work to attach a photo to.",
      suggestReason: "Attach a work-in-progress photo to the active job.",
      priority: boost("production", 70),
    },
    {
      key: "add_to_cart", label: "Add to Cart", functionKey: "add_to_cart", targetForm: "add_to_cart",
      href: `/sales?view=browse&product=${productId}`,
      valid: state.saleReady && !state.inActiveCart,
      invalidReason: state.isSold ? "Product is already sold." : state.inActiveCart ? "Product is already in an active cart." : "Product is not ready for sale yet.",
      suggestReason: "Product is ready for sale.",
      priority: boost("sales", 36),
    },
    {
      key: "checkout", label: "Checkout", functionKey: "checkout", targetForm: "checkout",
      href: `/sales?view=cart`,
      valid: state.inActiveCart,
      invalidReason: "Product is not in an active cart.",
      suggestReason: "Product is in an active cart and can be checked out.",
      priority: boost("sales", 34),
    },
    {
      key: "open_cart", label: "Open Cart", functionKey: "add_to_cart", targetForm: null,
      href: `/sales?view=cart`,
      valid: state.inActiveCart,
      invalidReason: "Product is not in an active cart.",
      suggestReason: "Open the active cart containing this product.",
      priority: boost("sales", 58),
    },
    {
      key: "show_similar", label: "Show Similar Products", functionKey: "show_similar_products", targetForm: null,
      href: `/sales?view=browse&similar=${productId}`,
      valid: state.saleReady || state.isSold,
      invalidReason: "Similar products are shown for sale-ready items.",
      suggestReason: "Browse products similar to this one.",
      priority: boost("sales", 72),
    },
    {
      key: "request_discount", label: "Request Discount", functionKey: "request_discount", targetForm: null,
      href: `/sales/discount-approval?product=${productId}`,
      valid: state.saleReady || state.inActiveCart,
      invalidReason: "Discounts apply to sale-ready products.",
      suggestReason: "Request a discount approval for this product.",
      priority: boost("sales", 74),
    },
    {
      key: "request_catalogue_photo", label: "Request Catalogue Photo", functionKey: "request_catalogue_photo", targetForm: null,
      href: `/sales/catalogue?product=${productId}`,
      valid: !state.hasApprovedCataloguePhoto,
      invalidReason: "An approved catalogue photo already exists.",
      suggestReason: "Product has no approved catalogue photo.",
      priority: boost("sales", 52),
    },
  ];

  const visible = candidates.filter((candidate) => allowed.has(candidate.functionKey));
  const validActions = visible.filter((candidate) => candidate.valid).sort((a, b) => a.priority - b.priority);
  const suggested = validActions[0] || null;

  // Disabled actions: relevant to the worker's own context, permitted, but state-invalid.
  const contextKeys: Record<ProductOSContext, string[]> = {
    warehouse: ["print_barcode", "inward_stock", "godown_transfer", "stock_verification"],
    production: ["receive_work", "qc_check", "create_job_issue"],
    purchase: ["complete_item_master", "map_supplier_item", "link_invoice"],
    sales: ["add_to_cart", "checkout", "request_discount"],
    general: [],
  };
  const disabledActionsWithReasons: DisabledProductOSAction[] = visible
    .filter((candidate) => !candidate.valid && contextKeys[context].includes(candidate.key))
    .map((candidate) => ({ action: { key: candidate.key, label: candidate.label, functionKey: candidate.functionKey, targetForm: candidate.targetForm }, reason: candidate.invalidReason }));

  const exceptions: string[] = [];
  if (!state.hasBarcode) exceptions.push("Barcode / business product code missing");
  state.itemMasterMissing.forEach((item) => exceptions.push(`${item} missing`));
  if (state.hasStock && !state.hasLocation) exceptions.push("Location / godown missing");
  if (state.saleReady && !state.hasSellingPrice) exceptions.push("Selling price missing");
  if (state.saleReady && !state.hasApprovedCataloguePhoto) exceptions.push("Approved catalogue photo missing");

  return {
    suggestedAction: suggested ? { key: suggested.key, label: suggested.label, href: suggested.href, functionKey: suggested.functionKey, targetForm: suggested.targetForm } : null,
    reason: suggested?.suggestReason || "No suggested action for the current product state and your access.",
    targetForm: suggested?.targetForm || null,
    targetHref: suggested?.href || null,
    otherAllowedActions: validActions.slice(1).map((candidate) => ({ key: candidate.key, label: candidate.label, href: candidate.href, functionKey: candidate.functionKey, targetForm: candidate.targetForm })),
    disabledActionsWithReasons,
    exceptions,
    context,
  };
}
