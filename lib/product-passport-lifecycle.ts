import type * as T from "@/lib/os-types";

export type ProductPassportMajorTab = "purchase" | "production" | "inventory" | "sales" | "visual-fingerprint";
export type MilestoneState = "completed" | "current" | "next" | "blocked" | "future";

export type ProductPassportMilestone = {
  id: string;
  label: string;
  state: MilestoneState;
  explanation?: string;
};

export type ProductPassportLifecycleFacts = {
  hasIntake: boolean;
  hasInvoice: boolean;
  hasSupplierItemCode: boolean;
  hasBusinessCode: boolean;
  hasBarcode: boolean;
  labelPrinted: boolean;
  hasJobIssue: boolean;
  hasActiveJob: boolean;
  hasJobReceive: boolean;
  hasQc: boolean;
  hasOpenQc: boolean;
  hasRateQuote: boolean;
  hasRateApproval: boolean;
  hasCorrection: boolean;
  hasLocation: boolean;
  hasStockMovement: boolean;
  hasAvailableStock: boolean;
  isReadyForSale: boolean;
  isSold: boolean;
  hasSellingPrice: boolean;
  hasApprovedCataloguePhoto: boolean;
  hasCart: boolean;
  hasCustomerInteraction: boolean;
  hasSale: boolean;
  hasAlterationOrReturn: boolean;
  hasVisualPhotos: boolean;
  hasColourPalette: boolean;
  hasVisualAttributes: boolean;
  hasVisualComponents: boolean;
  hasApprovedEvidence: boolean;
  hasSimilarProducts: boolean;
  isIssueable: boolean;
};

export type ProductPassportLifecycleState = {
  productId: string;
  currentMajorTab: ProductPassportMajorTab;
  currentMilestone: string;
  completedMilestones: string[];
  blockedMilestones: string[];
  nextAction: string;
  nextActionHref: string;
  ownerAttentionItems: string[];
  facts: ProductPassportLifecycleFacts;
};

export type LifecycleRelatedRecords = Partial<ProductPassportLifecycleFacts>;

const milestoneDefinitions: Record<ProductPassportMajorTab, Array<{ id: string; label: string }>> = {
  purchase: [
    { id: "intake", label: "Intake" },
    { id: "invoice", label: "Supplier Invoice" },
    { id: "supplier-code", label: "Supplier Item Code" },
    { id: "business-code", label: "Business Product Code" },
    { id: "barcode-label", label: "Barcode / Label" },
    { id: "send-production", label: "Send to Production" },
  ],
  production: [
    { id: "job-issue", label: "Job Issue" },
    { id: "in-work", label: "In Work" },
    { id: "job-receive", label: "Job Receive" },
    { id: "qc", label: "QC" },
    { id: "rate-approval", label: "Rate Approval" },
    { id: "correction", label: "Correction / Rework" },
  ],
  inventory: [
    { id: "location", label: "Current Location" },
    { id: "movements", label: "Stock Movement" },
    { id: "barcode-label", label: "Barcode / Label" },
    { id: "ready-stock", label: "Ready Stock" },
    { id: "ready-sale", label: "Ready for Sale" },
  ],
  sales: [
    { id: "catalogue", label: "Catalogue Readiness" },
    { id: "cart", label: "Cart" },
    { id: "interaction", label: "Customer Interaction" },
    { id: "checkout", label: "Checkout" },
    { id: "sold", label: "Sold" },
    { id: "alteration-return", label: "Alteration / Return" },
  ],
  "visual-fingerprint": [
    { id: "photos", label: "Photos" },
    { id: "colour-palette", label: "Colour Palette" },
    { id: "attributes", label: "Product Attributes" },
    { id: "components", label: "Components" },
    { id: "evidence", label: "Evidence" },
    { id: "catalogue-approval", label: "Catalogue Approval" },
    { id: "similar-products", label: "Similar Products" },
  ],
};

const hrefFor = (productId: string, tab: ProductPassportMajorTab, milestone: string) =>
  `/products/${productId}?tab=${tab}&milestone=${milestone}`;

export function getProductPassportLifecycleState(
  product: T.Product,
  relatedRecords: LifecycleRelatedRecords,
): ProductPassportLifecycleState {
  const stage = String(product.status || "").toLowerCase();
  const facts: ProductPassportLifecycleFacts = {
    hasIntake: true,
    hasInvoice: false,
    hasSupplierItemCode: Boolean(product.supplier_item_code),
    hasBusinessCode: Boolean(product.business_product_code),
    hasBarcode: Boolean(product.barcode_value || product.barcode || product.business_product_code),
    labelPrinted: false,
    hasJobIssue: false,
    hasActiveJob: false,
    hasJobReceive: false,
    hasQc: false,
    hasOpenQc: false,
    hasRateQuote: false,
    hasRateApproval: false,
    hasCorrection: false,
    hasLocation: Boolean(product.current_location_id),
    hasStockMovement: false,
    hasAvailableStock: false,
    isReadyForSale: /ready_for_sale|ready|in_stock/.test(stage),
    isSold: stage === "sold",
    hasSellingPrice: false,
    hasApprovedCataloguePhoto: false,
    hasCart: false,
    hasCustomerInteraction: false,
    hasSale: false,
    hasAlterationOrReturn: false,
    hasVisualPhotos: false,
    hasColourPalette: false,
    hasVisualAttributes: false,
    hasVisualComponents: false,
    hasApprovedEvidence: false,
    hasSimilarProducts: false,
    isIssueable: !/sold|in_production|with_|in_work/.test(stage),
    ...relatedRecords,
  };

  const completed: string[] = [];
  const blocked: string[] = [];
  const mark = (tab: ProductPassportMajorTab, milestone: string, value: boolean) => {
    if (value) completed.push(`${tab}:${milestone}`);
  };
  mark("purchase", "intake", facts.hasIntake);
  mark("purchase", "invoice", facts.hasInvoice);
  mark("purchase", "supplier-code", facts.hasSupplierItemCode);
  mark("purchase", "business-code", facts.hasBusinessCode);
  mark("purchase", "barcode-label", facts.labelPrinted);
  mark("purchase", "send-production", facts.hasJobIssue);
  mark("production", "job-issue", facts.hasJobIssue);
  mark("production", "in-work", facts.hasJobReceive || (facts.hasJobIssue && !facts.hasActiveJob));
  mark("production", "job-receive", facts.hasJobReceive);
  mark("production", "qc", facts.hasQc && !facts.hasOpenQc);
  mark("production", "rate-approval", facts.hasRateApproval);
  mark("production", "correction", facts.hasCorrection && !facts.hasOpenQc);
  mark("inventory", "location", facts.hasLocation);
  mark("inventory", "movements", facts.hasStockMovement);
  mark("inventory", "barcode-label", facts.labelPrinted);
  mark("inventory", "ready-stock", facts.hasAvailableStock);
  mark("inventory", "ready-sale", facts.isReadyForSale && facts.hasSellingPrice);
  mark("sales", "catalogue", facts.hasApprovedCataloguePhoto);
  mark("sales", "cart", facts.hasCart || facts.hasSale);
  mark("sales", "interaction", facts.hasCustomerInteraction);
  mark("sales", "checkout", facts.hasSale);
  mark("sales", "sold", facts.isSold || facts.hasSale);
  mark("sales", "alteration-return", facts.hasAlterationOrReturn);
  mark("visual-fingerprint", "photos", facts.hasVisualPhotos);
  mark("visual-fingerprint", "colour-palette", facts.hasColourPalette);
  mark("visual-fingerprint", "attributes", facts.hasVisualAttributes);
  mark("visual-fingerprint", "components", facts.hasVisualComponents);
  mark("visual-fingerprint", "evidence", facts.hasApprovedEvidence);
  mark("visual-fingerprint", "catalogue-approval", facts.hasApprovedCataloguePhoto);
  mark("visual-fingerprint", "similar-products", facts.hasSimilarProducts);

  if (!facts.hasBusinessCode) blocked.push("purchase:barcode-label");
  if (!facts.isIssueable && !facts.hasJobIssue) blocked.push("purchase:send-production", "production:job-issue");
  if (!facts.hasActiveJob) blocked.push("production:job-receive");
  if (!facts.hasJobReceive && !facts.hasQc) blocked.push("production:qc");
  if (!facts.hasRateQuote) blocked.push("production:rate-approval");
  if (!facts.hasOpenQc && !facts.hasCorrection) blocked.push("production:correction");
  if (!facts.hasAvailableStock) blocked.push("inventory:ready-sale");
  if (!facts.hasCart) blocked.push("sales:checkout");
  if (!facts.hasSale) blocked.push("sales:sold", "sales:alteration-return");

  let currentMajorTab: ProductPassportMajorTab = "inventory";
  let currentMilestone = "location";
  let nextAction = "Review stock location";
  let nextActionHref = hrefFor(product.id, "inventory", "location");

  if (facts.hasOpenQc) {
    currentMajorTab = "production";
    currentMilestone = "qc";
    nextAction = "Resolve QC issue";
    nextActionHref = hrefFor(product.id, "production", "qc");
  } else if (facts.hasActiveJob) {
    currentMajorTab = "production";
    currentMilestone = "job-receive";
    nextAction = "Receive work";
    nextActionHref = hrefFor(product.id, "production", "job-receive");
  } else if (facts.hasRateQuote && !facts.hasRateApproval) {
    currentMajorTab = "production";
    currentMilestone = "rate-approval";
    nextAction = "Approve rate";
    nextActionHref = hrefFor(product.id, "production", "rate-approval");
  } else if (!facts.hasBusinessCode) {
    currentMajorTab = "purchase";
    currentMilestone = "business-code";
    nextAction = "Complete product code";
    nextActionHref = hrefFor(product.id, "purchase", "business-code");
  } else if (!facts.labelPrinted) {
    currentMajorTab = "purchase";
    currentMilestone = "barcode-label";
    nextAction = "Print barcode label";
    nextActionHref = hrefFor(product.id, "purchase", "barcode-label");
  } else if (facts.isIssueable && !facts.hasJobIssue && !facts.isReadyForSale) {
    currentMajorTab = "purchase";
    currentMilestone = "send-production";
    nextAction = "Send to production";
    nextActionHref = hrefFor(product.id, "purchase", "send-production");
  } else if (facts.isReadyForSale && !facts.hasApprovedCataloguePhoto) {
    currentMajorTab = "visual-fingerprint";
    currentMilestone = "catalogue-approval";
    nextAction = "Add catalogue photo";
    nextActionHref = hrefFor(product.id, "visual-fingerprint", "catalogue-approval");
  } else if (facts.isReadyForSale && facts.hasApprovedCataloguePhoto && !facts.hasCart && !facts.isSold) {
    currentMajorTab = "sales";
    currentMilestone = "cart";
    nextAction = "Add to cart";
    nextActionHref = hrefFor(product.id, "sales", "cart");
  } else if (facts.hasCart && !facts.hasSale) {
    currentMajorTab = "sales";
    currentMilestone = "checkout";
    nextAction = "Checkout";
    nextActionHref = hrefFor(product.id, "sales", "checkout");
  } else if (facts.isSold || facts.hasSale) {
    currentMajorTab = "sales";
    currentMilestone = "sold";
    nextAction = "Review sale record";
    nextActionHref = hrefFor(product.id, "sales", "sold");
  }

  const ownerAttentionItems = [
    !facts.hasInvoice ? "Supplier invoice is not linked" : null,
    !facts.hasBusinessCode ? "Business product code is incomplete" : null,
    !facts.hasLocation ? "Current location is missing" : null,
    facts.hasOpenQc ? "QC issue requires resolution" : null,
    facts.hasRateQuote && !facts.hasRateApproval ? "Worker rate requires approval" : null,
    facts.isReadyForSale && !facts.hasApprovedCataloguePhoto ? "Catalogue photo is not approved" : null,
  ].filter(Boolean) as string[];

  return {
    productId: product.id,
    currentMajorTab,
    currentMilestone,
    completedMilestones: completed,
    blockedMilestones: Array.from(new Set(blocked)),
    nextAction,
    nextActionHref,
    ownerAttentionItems,
    facts,
  };
}

export function getMajorLifecycleTabs(state: ProductPassportLifecycleState) {
  return (["purchase", "production", "inventory", "sales", "visual-fingerprint"] as ProductPassportMajorTab[]).map((id) => ({
    id,
    label: id === "visual-fingerprint" ? "Visual Fingerprint" : `${id.charAt(0).toUpperCase()}${id.slice(1)}`,
    current: state.currentMajorTab === id,
  }));
}

export function getMilestonesForTab(tab: ProductPassportMajorTab, state: ProductPassportLifecycleState): ProductPassportMilestone[] {
  const definitions = milestoneDefinitions[tab];
  const currentIndex = definitions.findIndex((item) => item.id === state.currentMilestone && state.currentMajorTab === tab);
  return definitions.map((item, index) => {
    const key = `${tab}:${item.id}`;
    if (state.completedMilestones.includes(key)) return { ...item, state: "completed" as const };
    if (state.blockedMilestones.includes(key)) return { ...item, state: "blocked" as const, explanation: getMilestoneContent(tab, item.id).unavailable };
    if (state.currentMajorTab === tab && state.currentMilestone === item.id) return { ...item, state: "current" as const };
    if (currentIndex >= 0 && index === currentIndex + 1) return { ...item, state: "next" as const };
    return { ...item, state: "future" as const };
  });
}

export function getMilestoneContent(tab: ProductPassportMajorTab, milestone: string) {
  const lookup: Record<string, { title: string; unavailable: string }> = {
    "purchase:invoice": { title: "Supplier Invoice", unavailable: "Add or link a supplier invoice before this record can be completed." },
    "purchase:business-code": { title: "Business Product Code", unavailable: "Supplier, designer, category, design number, and piece serial are required." },
    "purchase:barcode-label": { title: "Barcode / Label", unavailable: "Complete the business product code before printing a label." },
    "purchase:send-production": { title: "Send to Production", unavailable: "Only available stock that is not sold or already issued can be sent to production." },
    "production:job-issue": { title: "Job Issue", unavailable: "This product is not currently eligible for a new job issue." },
    "production:job-receive": { title: "Job Receive", unavailable: "An active job issue is required before work can be received." },
    "production:qc": { title: "Quality Control", unavailable: "QC becomes available when work is received or an issue is recorded." },
    "production:rate-approval": { title: "Rate Approval", unavailable: "Rate approval appears when a quoted rate is recorded." },
    "production:correction": { title: "Correction / Rework", unavailable: "Correction work appears when QC identifies an issue." },
    "inventory:ready-sale": { title: "Ready for Sale", unavailable: "Available stock and selling readiness are required." },
    "sales:checkout": { title: "Checkout", unavailable: "Add this product to a cart before checkout." },
    "sales:sold": { title: "Sold", unavailable: "A confirmed sale record is required." },
    "sales:alteration-return": { title: "Alteration / Return", unavailable: "Alterations and returns require a linked sale." },
  };
  return lookup[`${tab}:${milestone}`] || {
    title: milestoneDefinitions[tab].find((item) => item.id === milestone)?.label || milestone,
    unavailable: "This milestone is not available for the product's current lifecycle state.",
  };
}

export function getProductNextAction(state: ProductPassportLifecycleState) {
  return { label: state.nextAction, href: state.nextActionHref };
}
