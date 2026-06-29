import type * as T from "@/lib/os-types";
import type { FieldProvenance, FinancialRecord, OperationalEvent, ProductTrackingState, TrackingRole } from "@/lib/os-foundation-types";
import { evidenceFromProductMedia } from "@/lib/evidence-files";
import { deriveFinancialRecordsFromStore } from "@/lib/financial-records";
import { mergeOperationalEvents } from "@/lib/operational-events";
import { getProductOwnerAttentionItems } from "@/lib/owner-attention";
import { getProductPassportLifecycleState, type LifecycleRelatedRecords } from "@/lib/product-passport-lifecycle";
import { getProductNextAction } from "@/lib/product-next-action";
import { getProductCurrentResponsibility } from "@/lib/product-responsibility";
import { getCurrentProductVersion, getVersionQuantitySummary } from "@/lib/product-version-foundation";
import { filterProductForRole, getVisibleProductFields } from "@/lib/role-field-visibility";

export type ProductTrackingRelatedRecords = {
  businessId: string;
  productVersions: T.ProductVersion[];
  purchaseLines: T.PurchaseLineItem[];
  purchaseInvoices: T.PurchaseEntry[];
  jobs: T.ProductionJob[];
  jobIssues: T.JobIssueSlip[];
  jobReceiveRecords: T.JobReceiveRecord[];
  jobReceiveLines: T.JobReceiveLine[];
  qcRecords: T.QCRecord[];
  inventoryMovements: T.InventoryMovement[];
  inventoryUnits: T.InventoryUnit[];
  salesRecords: T.SaleEntry[];
  saleLines: T.SaleLineItem[];
  salesCarts: T.CustomerCart[];
  cartItems: T.CustomerCartItem[];
  customerPassports: T.CustomerPassport[];
  interactions: T.CustomerInteraction[];
  media: T.ProductMedia[];
  printQueue: T.PrintQueueItem[];
  visualFingerprints: T.ProductVisualFingerprint[];
  discountRequests: T.DiscountRequest[];
  alterationRequests: T.AlterationRequest[];
  salesReturns: T.SalesReturn[];
  supplierDocuments: T.SupplierDocument[];
  parties: T.ExternalParty[];
  profiles: T.PersonProfile[];
  locations: T.InventoryLocation[];
  operationalEvents?: OperationalEvent[];
  rawEvents?: T.RawDataEvent[];
  fieldProvenance?: FieldProvenance[];
  financialRecords?: FinancialRecord[];
  lifecycleFacts?: LifecycleRelatedRecords;
};

function ageLabel(value?: string | null) {
  if (!value) return null;
  const ms = Date.now() - new Date(value).getTime();
  const days = Math.floor(ms / (24 * 60 * 60 * 1000));
  if (days <= 0) return "Today";
  if (days === 1) return "1 day";
  if (days < 30) return `${days} days`;
  const months = Math.floor(days / 30);
  return months === 1 ? "1 month" : `${months} months`;
}

export function getProductTrackingState(input: {
  productPassport: T.Product;
  relatedRecords: ProductTrackingRelatedRecords;
  currentUserRole?: TrackingRole;
}): ProductTrackingState {
  const { productPassport, relatedRecords, currentUserRole = "viewer" } = input;
  const productId = productPassport.id;
  const businessId = relatedRecords.businessId;

  const versionsForProduct = relatedRecords.productVersions.filter((row) => row.product_passport_id === productId);
  const currentVersion = getCurrentProductVersion(productPassport, relatedRecords.productVersions);
  const quantitySummary = getVersionQuantitySummary(currentVersion);
  const productMedia = relatedRecords.media.filter((row) => row.product_id === productId);
  const productJobs = relatedRecords.jobs.filter((row) => row.product_id === productId);
  const productJobIssues = relatedRecords.jobIssues.filter((row) => row.product_id === productId);
  const productQc = relatedRecords.qcRecords.filter((row) => row.product_id === productId);
  const productMovements = relatedRecords.inventoryMovements.filter((row) => row.product_id === productId);
  const productUnits = relatedRecords.inventoryUnits.filter((row) => row.product_id === productId);
  const productSaleLines = relatedRecords.saleLines.filter((row) => row.product_id === productId);
  const productSales = relatedRecords.salesRecords.filter((row) => productSaleLines.some((line) => line.sale_entry_id === row.id));
  const productCartItems = relatedRecords.cartItems.filter((row) => row.product_passport_id === productId);
  const productInteractions = relatedRecords.interactions.filter((row) => row.product_id === productId);
  const productPrintJobs = relatedRecords.printQueue.filter((row) => row.document_id === productId);
  const productSupplierDocs = relatedRecords.supplierDocuments.filter((row) => row.product_passport_id === productId);
  const productPurchaseLines = relatedRecords.purchaseLines.filter((row) => row.mapped_product_passport_id === productId || row.product_id === productId);
  const visualFingerprint = relatedRecords.visualFingerprints.find((row) => row.product_passport_id === productId) || null;
  const location = relatedRecords.locations.find((row) => row.id === (currentVersion?.location || productPassport.current_location_id));

  const lifecycleFacts: LifecycleRelatedRecords = relatedRecords.lifecycleFacts || {
    hasIntake: Boolean(currentVersion || productPassport.created_at),
    hasInvoice: Boolean(productSupplierDocs.length || productPurchaseLines.length),
    hasSupplierItemCode: Boolean(productPassport.supplier_item_code),
    hasBusinessCode: Boolean(productPassport.business_product_code),
    hasBarcode: Boolean(productPassport.barcode_value || productPassport.barcode || productPassport.business_product_code),
    labelPrinted: productPrintJobs.some((row) => row.status === "printed"),
    hasJobIssue: Boolean(productJobIssues.length || productJobs.length),
    hasActiveJob: productJobs.some((row) => ["sent", "acknowledged", "in_progress", "correction_needed"].includes(row.status)),
    hasJobReceive: relatedRecords.jobReceiveLines.some((row) => row.product_passport_id === productId),
    hasQc: Boolean(productQc.length),
    hasOpenQc: productQc.some((row) => row.resolution_status === "open"),
    hasRateQuote: productJobs.some((row) => Number(row.quoted_rate || 0) > 0),
    hasRateApproval: productJobs.some((row) => Number(row.agreed_rate || 0) > 0),
    hasCorrection: productQc.some((row) => ["sent_back", "resolved"].includes(row.resolution_status)),
    hasLocation: Boolean(location),
    hasStockMovement: Boolean(productMovements.length),
    hasAvailableStock: productUnits.some((row) => row.quantity > 0 && row.status !== "sold"),
    isReadyForSale: currentVersion?.stage === "ready_for_sale" || ["ready_for_sale", "ready", "in_stock"].includes(productPassport.status),
    isSold: currentVersion?.stage === "sold" || productPassport.status === "sold",
    hasSellingPrice: productUnits.some((row) => Number(row.selling_price || 0) > 0),
    hasApprovedCataloguePhoto: productMedia.some((row) => (row.typed_media_type === "final_catalogue_photo" || row.catalogue_approved) && row.approval_status === "approved"),
    hasCart: Boolean(productCartItems.length),
    hasCustomerInteraction: Boolean(productInteractions.length),
    hasSale: Boolean(productSales.length),
    hasAlterationOrReturn: relatedRecords.alterationRequests.some((row) => row.product_id === productId) || relatedRecords.salesReturns.some((row) => row.product_id === productId),
    hasVisualPhotos: productMedia.length > 0,
    hasColourPalette: false,
    hasVisualAttributes: false,
    hasVisualComponents: false,
    hasApprovedEvidence: productMedia.some((row) => row.approval_status === "approved"),
    hasSimilarProducts: false,
    isIssueable: productUnits.some((row) => row.quantity > 0 && row.status !== "sold") && !productJobs.some((row) => ["sent", "in_progress"].includes(row.status)),
  };

  const lifecycleState = getProductPassportLifecycleState(productPassport, lifecycleFacts);
  const currentResponsibility = getProductCurrentResponsibility({
    productPassport,
    productVersions: versionsForProduct,
    jobIssues: productJobIssues,
    jobs: productJobs,
    inventoryMovements: productMovements,
    purchaseInvoices: relatedRecords.purchaseInvoices,
    purchaseLines: productPurchaseLines,
    salesCarts: relatedRecords.salesCarts,
    cartItems: productCartItems,
    salesRecords: productSales,
    saleLines: productSaleLines,
    profiles: relatedRecords.profiles,
    customers: relatedRecords.customerPassports,
    parties: relatedRecords.parties,
    locations: relatedRecords.locations,
  });

  const ownerAttentionItems = getProductOwnerAttentionItems({
    businessId,
    productPassport,
    productVersions: versionsForProduct,
    purchaseLines: productPurchaseLines,
    purchaseInvoices: relatedRecords.purchaseInvoices,
    jobs: productJobs,
    jobIssues: productJobIssues,
    qcRecords: productQc,
    printQueue: productPrintJobs,
    media: productMedia,
    visualFingerprint,
    cartItems: productCartItems,
    customerCarts: relatedRecords.salesCarts,
    discountRequests: relatedRecords.discountRequests.filter((row) => row.product_id === productId),
    alterationRequests: relatedRecords.alterationRequests.filter((row) => row.product_id === productId),
    salesReturns: relatedRecords.salesReturns.filter((row) => row.product_id === productId),
    supplierDocuments: productSupplierDocs,
  });

  const nextAction = getProductNextAction({
    productPassportId: productId,
    lifecycleState,
    currentResponsibility,
    ownerAttentionItems,
    role: currentUserRole,
  });

  const events = mergeOperationalEvents(
    relatedRecords.operationalEvents || [],
    relatedRecords.rawEvents || [],
    businessId,
  );
  const productEvents = events.filter((event) => event.linked_product_passport_id === productId);
  const lastEvent = productEvents[0] || null;

  const state: ProductTrackingState = {
    product_passport_id: productId,
    business_product_code: productPassport.business_product_code,
    supplier_item_code: productPassport.supplier_item_code,
    product_name: productPassport.title,
    current_version: currentVersion ? {
      id: currentVersion.id,
      version_number: currentVersion.version_number,
      version_label: currentVersion.notes || null,
      stage: currentVersion.stage,
      ...quantitySummary,
    } : null,
    lifecycle_stage: currentVersion?.stage || productPassport.status,
    current_major_tab: lifecycleState.currentMajorTab,
    current_milestone: lifecycleState.currentMilestone,
    current_location: location?.name || null,
    current_holder_profile_id: currentResponsibility.current_holder_profile_id || null,
    current_holder_name: currentResponsibility.current_holder_name || null,
    current_responsibility_label: currentResponsibility.current_responsibility_label,
    responsibility_reason: currentResponsibility.responsibility_reason,
    linked_record_type: currentResponsibility.linked_record_type || null,
    linked_record_id: currentResponsibility.linked_record_id || null,
    due_date: currentResponsibility.due_date || nextAction.next_action_due_date || null,
    age_label: ageLabel(lastEvent?.created_at || productPassport.updated_at),
    next_action: nextAction,
    owner_attention_items: ownerAttentionItems,
    is_overdue: currentResponsibility.is_overdue || ownerAttentionItems.some((item) => item.severity === "urgent"),
    last_event: lastEvent,
    last_updated: productPassport.updated_at,
    visible_fields_for_role: getVisibleProductFields(currentUserRole),
  };

  return filterProductForRole(state, currentUserRole) as ProductTrackingState;
}

export function buildProductTrackingRelatedRecords(snapshot: {
  businessGroup: T.BusinessGroup;
  productVersions: T.ProductVersion[];
  purchases: T.PurchaseEntry[];
  purchaseLines: T.PurchaseLineItem[];
  jobs: T.ProductionJob[];
  jobIssueSlips: T.JobIssueSlip[];
  jobReceiveRecords: T.JobReceiveRecord[];
  jobReceiveLines: T.JobReceiveLine[];
  qcRecords: T.QCRecord[];
  movements: T.InventoryMovement[];
  inventoryUnits: T.InventoryUnit[];
  saleEntries: T.SaleEntry[];
  saleLines: T.SaleLineItem[];
  customerCarts: T.CustomerCart[];
  customerCartItems: T.CustomerCartItem[];
  customerPassports: T.CustomerPassport[];
  interactions: T.CustomerInteraction[];
  media: T.ProductMedia[];
  printQueue: T.PrintQueueItem[];
  visualFingerprints: T.ProductVisualFingerprint[];
  discountRequests: T.DiscountRequest[];
  alterationRequests: T.AlterationRequest[];
  salesReturns: T.SalesReturn[];
  supplierDocuments: T.SupplierDocument[];
  parties: T.ExternalParty[];
  personProfiles: T.PersonProfile[];
  locations: T.InventoryLocation[];
  operationalEvents?: OperationalEvent[];
  rawEvents?: T.RawDataEvent[];
  fieldProvenance?: FieldProvenance[];
}): ProductTrackingRelatedRecords {
  const businessId = snapshot.businessGroup.id;
  const financialRecords = deriveFinancialRecordsFromStore({
    businessId,
    purchases: snapshot.purchases,
    purchaseLines: snapshot.purchaseLines,
    jobs: snapshot.jobs,
    jobReceiveRecords: snapshot.jobReceiveRecords,
    sales: snapshot.saleEntries,
    saleLines: snapshot.saleLines,
    discountRequests: snapshot.discountRequests,
    salesReturns: snapshot.salesReturns,
  });

  return {
    businessId,
    productVersions: snapshot.productVersions,
    purchaseLines: snapshot.purchaseLines,
    purchaseInvoices: snapshot.purchases,
    jobs: snapshot.jobs,
    jobIssues: snapshot.jobIssueSlips,
    jobReceiveRecords: snapshot.jobReceiveRecords,
    jobReceiveLines: snapshot.jobReceiveLines,
    qcRecords: snapshot.qcRecords,
    inventoryMovements: snapshot.movements,
    inventoryUnits: snapshot.inventoryUnits,
    salesRecords: snapshot.saleEntries,
    saleLines: snapshot.saleLines,
    salesCarts: snapshot.customerCarts,
    cartItems: snapshot.customerCartItems,
    customerPassports: snapshot.customerPassports,
    interactions: snapshot.interactions,
    media: snapshot.media,
    printQueue: snapshot.printQueue,
    visualFingerprints: snapshot.visualFingerprints,
    discountRequests: snapshot.discountRequests,
    alterationRequests: snapshot.alterationRequests,
    salesReturns: snapshot.salesReturns,
    supplierDocuments: snapshot.supplierDocuments,
    parties: snapshot.parties,
    profiles: snapshot.personProfiles,
    locations: snapshot.locations,
    operationalEvents: snapshot.operationalEvents,
    rawEvents: snapshot.rawEvents,
    fieldProvenance: snapshot.fieldProvenance,
    financialRecords,
  };
}

export function getEvidenceFilesForStore(media: T.ProductMedia[], businessId: string) {
  return evidenceFromProductMedia(media, businessId);
}
