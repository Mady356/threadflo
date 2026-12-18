import { businessDaysFromToday, businessToday } from "@/lib/threadflo/business-calendar";
import { getCustomerFacingProductImage } from "@/lib/customerFacingImages";
import { getProductLabelCodes } from "@/lib/product-labels";
import type * as T from "@/lib/os-types";

export type ProductPassportSearchContext =
  | "purchase"
  | "production"
  | "inventory"
  | "sales"
  | "visual_fingerprint"
  | "global";

export type ProductPassportSearchSort =
  | "recently_updated"
  | "newest_added"
  | "oldest_pending"
  | "name_az"
  | "stage"
  | "location"
  | "due_soon"
  | "overdue_first"
  | "catalogue_readiness"
  | "visual_readiness";

export type ProductPassportSearchFilters = {
  productType?: string;
  stage?: string;
  status?: string;
  locationId?: string;
  supplierId?: string;
  assignedWorkerId?: string;
  workerRole?: T.JobStage | "finisher" | "all";
  customerId?: string;
  colour?: string;
  fabric?: string;
  workType?: string;
  cataloguePhotoStatus?: string;
  visualReadiness?: string;
  visualEvidence?: "missing" | "partial" | "approved";
  invoiceStatus?: string;
  dueStatus?: "overdue" | "due_soon" | "on_track";
  readyForSale?: boolean;
  soldState?: "sold" | "unsold";
};

export type ProductPassportSearchData = {
  productVersions?: T.ProductVersion[];
  parties?: T.ExternalParty[];
  locations?: T.InventoryLocation[];
  purchases?: T.PurchaseEntry[];
  purchaseLines?: T.PurchaseLineItem[];
  purchaseLineAllocations?: T.PurchaseLineItemAllocation[];
  supplierDocuments?: T.SupplierDocument[];
  inventoryUnits?: T.InventoryUnit[];
  movements?: T.InventoryMovement[];
  jobs?: T.ProductionJob[];
  qcRecords?: T.QCRecord[];
  jobIssueSlips?: T.JobIssueSlip[];
  jobIssueLineItems?: T.JobIssueLineItem[];
  saleEntries?: T.SaleEntry[];
  saleLines?: T.SaleLineItem[];
  interactions?: T.CustomerInteraction[];
  customerPassports?: T.CustomerPassport[];
  customerPreferences?: T.CustomerPreference[];
  customerCarts?: T.CustomerCart[];
  customerCartItems?: T.CustomerCartItem[];
  visualFingerprints?: T.ProductVisualFingerprint[];
  visualAttributes?: T.ProductVisualAttribute[];
  visualComponents?: T.ProductVisualComponent[];
  media?: T.ProductMedia[];
};

export type ProductPassportSearchIndex = {
  product: T.Product;
  currentVersion: T.ProductVersion | null;
  codes: ReturnType<typeof getProductLabelCodes>;
  exactCodes: string[];
  basicFields: string[];
  purchaseFields: string[];
  productionFields: string[];
  inventoryFields: string[];
  salesFields: string[];
  visualFields: string[];
  peopleFields: string[];
  documentFields: string[];
  customerFacingStatus: string;
  cataloguePhotoStatus: string;
  visualReadiness: string;
  locationId: string | null;
  supplierId: string | null;
  assignedWorkerIds: string[];
  workerRoles: string[];
  customerIds: string[];
  invoiceStatuses: string[];
  dueStatus: "overdue" | "due_soon" | "on_track";
  readyForSale: boolean;
  sold: boolean;
  updatedAt: string;
  oldestPendingAt: string | null;
};

export type ProductPassportSearchResult = {
  product: T.Product;
  score: number;
  matchedFields: string[];
  index: ProductPassportSearchIndex;
};

const compact = (value: unknown) => String(value || "").toLowerCase().replace(/[^a-z0-9]/g, "");
const normalize = (value: unknown) => String(value || "").toLowerCase().trim();
export const normalizeProductCode = (value: unknown) => compact(value);

const values = (...items: unknown[]) =>
  items
    .flatMap((item) => Array.isArray(item) ? item : [item])
    .filter((item) => item !== null && item !== undefined && String(item).trim() !== "")
    .map((item) => String(item));

const unique = (items: string[]) => Array.from(new Set(items.filter(Boolean)));

const currentVersionFor = (product: T.Product, data: ProductPassportSearchData) => {
  const versions = (data.productVersions || []).filter((version) => version.product_passport_id === product.id);
  return versions.sort((a, b) => a.version_number - b.version_number || new Date(a.created_at).getTime() - new Date(b.created_at).getTime()).at(-1) || null;
};

const productPurchaseLines = (product: T.Product, data: ProductPassportSearchData, codes = getProductLabelCodes(product)) => {
  const codeSet = new Set([
    product.id,
    product.barcode,
    product.palki_sku,
    product.business_product_code,
    product.barcode_value,
    product.supplier_item_code,
    codes.productCode,
    codes.shortCode,
    codes.legacyBarcode,
    codes.barcodeValue,
  ].map(normalizeProductCode));
  return (data.purchaseLines || []).filter((line) =>
    line.product_id === product.id ||
    line.mapped_product_passport_id === product.id ||
    Boolean(line.internal_code && codeSet.has(normalizeProductCode(line.internal_code))) ||
    Boolean(line.mapped_business_product_code && codeSet.has(normalizeProductCode(line.mapped_business_product_code))) ||
    Boolean(line.supplier_item_code && codeSet.has(normalizeProductCode(line.supplier_item_code))) ||
    Boolean(line.supplier_code && codeSet.has(normalizeProductCode(line.supplier_code)))
  );
};

const getDueStatus = (jobs: T.ProductionJob[]) => {
  const active = jobs.filter((job) => !["completed", "cancelled"].includes(job.status));
  const today = businessToday();
  if (active.some((job) => job.due_date && job.due_date < today)) return "overdue";
  const soon = businessDaysFromToday(3);
  if (active.some((job) => job.due_date && job.due_date <= soon)) return "due_soon";
  return "on_track";
};

export function getProductPassportSearchIndex(product: T.Product, data: ProductPassportSearchData = {}): ProductPassportSearchIndex {
  const currentVersion = currentVersionFor(product, data);
  const codes = getProductLabelCodes(product);
  const units = (data.inventoryUnits || []).filter((unit) => unit.product_id === product.id);
  const locationId = currentVersion?.location || product.current_location_id || units[0]?.location_id || null;
  const location = (data.locations || []).find((item) => item.id === locationId) || null;
  const supplier = (data.parties || []).find((party) => party.id === product.supplier_id) || null;
  const purchaseLines = productPurchaseLines(product, data, codes);
  const purchases = purchaseLines.map((line) => (data.purchases || []).find((purchase) => purchase.id === line.purchase_entry_id)).filter(Boolean) as T.PurchaseEntry[];
  const allocations = (data.purchaseLineAllocations || []).filter((row) => row.product_passport_id === product.id);
  const supplierDocs = (data.supplierDocuments || []).filter((row) => row.product_passport_id === product.id || purchaseLines.some((line) => line.id === row.purchase_line_item_id));
  const jobs = (data.jobs || []).filter((job) => job.product_id === product.id);
  const activeJobs = jobs.filter((job) => !["completed", "cancelled"].includes(job.status));
  const assignedParties = unique(activeJobs.map((job) => job.assigned_party_id));
  const assignedWorkers = assignedParties.map((id) => (data.parties || []).find((party) => party.id === id)).filter(Boolean) as T.ExternalParty[];
  const qcRecords = (data.qcRecords || []).filter((record) => record.product_id === product.id);
  const slips = (data.jobIssueSlips || []).filter((slip) =>
    slip.product_id === product.id ||
    activeJobs.some((job) => slip.job_id === job.id) ||
    (slip.line_items || []).some((line) => line.product_passport_id === product.id) ||
    (slip.lines || []).some((line) => line.product_id === product.id)
  );
  const issueLineItems = (data.jobIssueLineItems || []).filter((line) => line.product_passport_id === product.id);
  const movements = (data.movements || []).filter((movement) => movement.product_id === product.id);
  const saleLines = (data.saleLines || []).filter((line) => line.product_id === product.id);
  const saleEntries = saleLines.map((line) => (data.saleEntries || []).find((sale) => sale.id === line.sale_entry_id)).filter(Boolean) as T.SaleEntry[];
  const interactions = (data.interactions || []).filter((interaction) => interaction.product_id === product.id);
  const customerIds = unique([
    ...interactions.flatMap((item) => [item.customer_id, item.customer_passport_id]),
    ...saleEntries.flatMap((sale) => [sale.customer_id, sale.customer_passport_id]),
  ].filter(Boolean) as string[]);
  const customers = (data.customerPassports || []).filter((passport) => customerIds.includes(passport.id) || customerIds.includes(passport.customer_id));
  const media = (data.media || []).filter((item) => item.product_id === product.id);
  const fingerprint = (data.visualFingerprints || []).find((item) => item.product_passport_id === product.id) || null;
  const visualAttributes = (data.visualAttributes || []).filter((item) => item.product_passport_id === product.id);
  const visualComponents = (data.visualComponents || []).filter((item) => item.product_passport_id === product.id);
  const imageState = getCustomerFacingProductImage(media);
  const openQc = qcRecords.some((record) => record.resolution_status === "open");
  const stage = currentVersion?.stage || product.status;
  const readyForSale = product.status !== "sold" && (["ready", "active", "ready_for_sale"].includes(product.status) || ["ready_for_sale", "finished_good"].includes(stage));
  const sold = product.status === "sold" || stage === "sold" || saleEntries.some((sale) => sale.status === "confirmed");

  const visualReadiness = fingerprint?.design_completion_status || (visualAttributes.length ? "draft" : "empty");
  const cataloguePhotoStatus = imageState.status === "available" ? "approved" : imageState.status;
  const invoiceStatuses = unique([
    ...purchases.map((purchase) => purchase.status),
    ...purchaseLines.map((line) => line.mapping_status || "unmapped"),
    purchases.length ? "" : "invoice_pending",
  ]);
  const oldestPendingAt = unique([
    ...activeJobs.map((job) => job.created_at),
    ...purchases.filter((purchase) => purchase.status !== "confirmed").map((purchase) => purchase.created_at),
  ]).sort()[0] || null;
  const updatedAt = [product.updated_at, currentVersion?.created_at, fingerprint?.updated_at, ...media.map((item) => item.updated_at || item.uploaded_at)]
    .filter(Boolean)
    .sort()
    .at(-1) || product.updated_at;

  const basicFields = values(
    product.title,
    product.id,
    product.product_type,
    product.category,
    product.status,
    product.color_note,
    product.price_band,
    product.barcode,
    product.palki_sku,
    product.business_product_code,
    product.barcode_value,
    product.supplier_item_code,
    product.supplier_item_description,
    product.supplier_code,
    product.designer_code,
    product.category_code,
    product.design_number,
    product.piece_serial,
    product.code_generation_status,
    codes.productCode,
    codes.shortCode,
    codes.legacyBarcode,
    codes.barcodeValue,
    currentVersion?.name,
    currentVersion?.stage,
    currentVersion?.unit,
    currentVersion?.quantity,
  );
  const purchaseFields = values(
    supplier?.name,
    supplier?.phone,
    supplier?.gstin,
    supplier?.location,
    supplier?.supplier_code,
    supplier?.known_supplier_prefixes,
    supplier?.default_payment_terms,
    purchases.map((purchase) => [purchase.invoice_number, purchase.invoice_date, purchase.status, purchase.gstin_supplier]),
    purchaseLines.map((line) => [line.raw_description, line.normalized_description, line.supplier_code, line.supplier_item_code, line.supplier_item_description, line.internal_code, line.mapped_business_product_code, line.mapping_status, line.hsn_code, line.unit]),
    allocations.map((row) => [row.allocation_type, row.allocated_unit, row.allocated_quantity]),
    supplierDocs.map((doc) => [doc.document_type, doc.status]),
  );
  const productionFields = values(
    jobs.map((job) => [job.stage, job.status, job.quality_status, job.instructions_text, job.due_date]),
    assignedWorkers.map((worker) => [worker.name, worker.party_type, worker.phone, worker.location]),
    slips.map((slip) => [slip.slip_number, slip.work_type, slip.instructions, slip.expected_return_date]),
    issueLineItems.map((line) => [line.item_name, line.source_stage, line.expected_next_stage, line.status, line.line_notes]),
    qcRecords.map((record) => [record.issue_type, record.severity, record.description, record.resolution_status]),
  );
  const inventoryFields = values(
    location?.name,
    location?.location_type,
    units.map((unit) => [unit.sku, unit.barcode, unit.status, unit.quantity, unit.received_date]),
    movements.map((movement) => [movement.movement_type, movement.reason, movement.quantity, movement.created_at]),
    currentVersion?.location,
  );
  const salesFields = values(
    product.product_type,
    product.category,
    product.color_note,
    saleEntries.map((sale) => [sale.invoice_number, sale.status, sale.customer_name, sale.customer_phone, sale.occasion, sale.looking_for, sale.notes]),
    saleLines.map((line) => [line.item_code, line.unit]),
    interactions.map((interaction) => [interaction.interaction_type, interaction.reason, interaction.occasion, interaction.notes]),
    customers.map((customer) => [customer.display_name, customer.primary_phone, customer.preferred_categories, customer.preferred_colours, customer.preferred_fabrics, customer.preferred_occasions]),
    (data.customerPreferences || []).filter((pref) => customers.some((customer) => customer.id === pref.customer_passport_id)).map((pref) => [pref.preference_type, pref.preference_value]),
    imageState.status,
    imageState.reason,
  );
  const visualFields = values(
    fingerprint && [
      fingerprint.product_type,
      fingerprint.primary_category,
      fingerprint.fabric,
      fingerprint.colour_family,
      fingerprint.colour_notes,
      fingerprint.occasion,
      fingerprint.style_tags,
      fingerprint.work_type,
      fingerprint.embroidery_type,
      fingerprint.print_type,
      fingerprint.weave_type,
      fingerprint.texture_notes,
      fingerprint.drape_notes,
      fingerprint.catalogue_photo_status,
      fingerprint.design_completion_status,
      fingerprint.extraction_status,
      fingerprint.component_status,
    ],
    visualAttributes.map((attribute) => [attribute.attribute_group, attribute.attribute_key, attribute.attribute_value, attribute.source, attribute.approved ? "approved" : "draft"]),
    visualComponents.map((component) => [component.component_type, component.component_name, component.description, component.colour_family, component.fabric, component.work_type, component.embroidery_type, component.pattern_type, component.motif_type, component.placement_notes, component.approval_status]),
    media.map((item) => [item.typed_media_type, item.evidence_role, item.approval_status, item.caption, item.notes, item.catalogue_approved ? "catalogue approved" : ""]),
    cataloguePhotoStatus,
    visualReadiness,
  );
  const peopleFields = values(supplier?.name, assignedWorkers.map((worker) => [worker.name, worker.party_type]), customers.map((customer) => [customer.display_name, customer.primary_phone]));
  const documentFields = values(purchases.map((purchase) => [purchase.invoice_number, purchase.status]), slips.map((slip) => slip.slip_number), supplierDocs.map((doc) => [doc.document_type, doc.status]));

  return {
    product,
    currentVersion,
    codes,
    exactCodes: unique(values(product.id, product.barcode, product.palki_sku, product.business_product_code, product.barcode_value, product.supplier_item_code, product.supplier_code, product.designer_code, product.category_code, product.design_number, product.piece_serial, codes.productCode, codes.shortCode, codes.legacyBarcode, codes.barcodeValue)),
    basicFields,
    purchaseFields,
    productionFields,
    inventoryFields,
    salesFields,
    visualFields,
    peopleFields,
    documentFields,
    customerFacingStatus: imageState.status,
    cataloguePhotoStatus,
    visualReadiness,
    locationId,
    supplierId: product.supplier_id || supplier?.id || null,
    assignedWorkerIds: assignedParties,
    workerRoles: unique(activeJobs.map((job) => job.stage === "finishing" ? "finisher" : job.stage)),
    customerIds,
    invoiceStatuses,
    dueStatus: getDueStatus(jobs),
    readyForSale,
    sold,
    updatedAt,
    oldestPendingAt,
  };
}

const contextGroups: Record<ProductPassportSearchContext, Array<keyof Pick<ProductPassportSearchIndex, "basicFields" | "purchaseFields" | "productionFields" | "inventoryFields" | "salesFields" | "visualFields" | "peopleFields" | "documentFields">>> = {
  purchase: ["basicFields", "purchaseFields", "documentFields", "peopleFields", "inventoryFields", "visualFields"],
  production: ["basicFields", "productionFields", "peopleFields", "inventoryFields", "documentFields", "visualFields"],
  inventory: ["basicFields", "inventoryFields", "productionFields", "purchaseFields", "visualFields"],
  sales: ["basicFields", "salesFields", "visualFields", "inventoryFields", "peopleFields"],
  visual_fingerprint: ["visualFields", "basicFields", "salesFields", "purchaseFields", "inventoryFields"],
  global: ["basicFields", "purchaseFields", "productionFields", "inventoryFields", "salesFields", "visualFields", "peopleFields", "documentFields"],
};

const contextWeight: Record<string, number> = {
  basicFields: 8,
  purchaseFields: 9,
  productionFields: 9,
  inventoryFields: 9,
  salesFields: 9,
  visualFields: 9,
  peopleFields: 7,
  documentFields: 8,
};

const scoreIndex = (index: ProductPassportSearchIndex, query: string, context: ProductPassportSearchContext) => {
  const q = normalize(query);
  const qCompact = compact(query);
  if (!q) return { score: 0, matchedFields: [] };
  if (index.exactCodes.some((code) => compact(code) === qCompact || normalize(code) === q)) {
    return { score: 1000, matchedFields: ["Product code"] };
  }
  const tokens = q.split(/\s+/).filter(Boolean);
  const groups = contextGroups[context];
  let score = 0;
  const matchedFields: string[] = [];
  for (const group of groups) {
    const fieldValues = index[group] as string[];
    const haystack = fieldValues.join(" ").toLowerCase();
    const compactHaystack = compact(haystack);
    const direct = haystack.includes(q) || compactHaystack.includes(qCompact);
    const tokenMatch = !direct && tokens.every((token) => haystack.includes(token) || compactHaystack.includes(compact(token)));
    if (direct || tokenMatch) {
      score += contextWeight[group] || 4;
      matchedFields.push(group.replace("Fields", ""));
      if (direct) score += 3;
    }
  }
  return { score, matchedFields: unique(matchedFields) };
};

const matchesFilters = (index: ProductPassportSearchIndex, filters: ProductPassportSearchFilters = {}) => {
  if (filters.productType && filters.productType !== "all" && normalize(index.product.product_type) !== normalize(filters.productType)) return false;
  if (filters.stage && filters.stage !== "all" && normalize(index.currentVersion?.stage || index.product.status) !== normalize(filters.stage)) return false;
  if (filters.status && filters.status !== "all" && normalize(index.product.status) !== normalize(filters.status) && !index.inventoryFields.some((value) => normalize(value) === normalize(filters.status))) return false;
  if (filters.locationId && filters.locationId !== "all" && index.locationId !== filters.locationId) return false;
  if (filters.supplierId && filters.supplierId !== "all" && index.supplierId !== filters.supplierId) return false;
  if (filters.assignedWorkerId && filters.assignedWorkerId !== "all" && !index.assignedWorkerIds.includes(filters.assignedWorkerId)) return false;
  if (filters.workerRole && filters.workerRole !== "all" && !index.workerRoles.includes(filters.workerRole)) return false;
  if (filters.customerId && filters.customerId !== "all" && !index.customerIds.includes(filters.customerId)) return false;
  if (filters.colour && filters.colour !== "all" && ![...index.basicFields, ...index.visualFields, ...index.salesFields].some((value) => normalize(value).includes(normalize(filters.colour)))) return false;
  if (filters.fabric && filters.fabric !== "all" && ![...index.basicFields, ...index.visualFields, ...index.salesFields].some((value) => normalize(value).includes(normalize(filters.fabric)))) return false;
  if (filters.workType && filters.workType !== "all" && ![...index.productionFields, ...index.visualFields].some((value) => normalize(value).includes(normalize(filters.workType)))) return false;
  if (filters.cataloguePhotoStatus && filters.cataloguePhotoStatus !== "all" && normalize(index.cataloguePhotoStatus) !== normalize(filters.cataloguePhotoStatus) && normalize(index.customerFacingStatus) !== normalize(filters.cataloguePhotoStatus)) return false;
  if (filters.visualReadiness && filters.visualReadiness !== "all" && normalize(index.visualReadiness) !== normalize(filters.visualReadiness)) return false;
  if (filters.visualEvidence === "missing" && index.visualFields.some((value) => /approved|uploaded|needs_review/.test(normalize(value)))) return false;
  if (filters.visualEvidence === "approved" && !index.visualFields.some((value) => normalize(value) === "approved")) return false;
  if (filters.invoiceStatus && filters.invoiceStatus !== "all" && !index.invoiceStatuses.some((status) => normalize(status) === normalize(filters.invoiceStatus))) return false;
  if (filters.dueStatus && index.dueStatus !== filters.dueStatus) return false;
  if (typeof filters.readyForSale === "boolean" && index.readyForSale !== filters.readyForSale) return false;
  if (filters.soldState === "sold" && !index.sold) return false;
  if (filters.soldState === "unsold" && index.sold) return false;
  return true;
};

const catalogueRank: Record<string, number> = { approved: 0, available: 0, pending_review: 1, photo_needed: 2, rejected: 3 };
const visualRank: Record<string, number> = { approved: 0, mostly_complete: 1, partial: 2, draft: 3, empty: 4 };
const rankCatalogue = (value: string) => catalogueRank[value] ?? 4;
const rankVisual = (value: string) => visualRank[value] ?? 5;

const sortResults = (results: ProductPassportSearchResult[], sort: ProductPassportSearchSort, hasQuery: boolean) => {
  const withScore = (compare: (a: ProductPassportSearchResult, b: ProductPassportSearchResult) => number) =>
    [...results].sort((a, b) => (hasQuery ? b.score - a.score : 0) || compare(a, b) || a.product.title.localeCompare(b.product.title));
  if (sort === "name_az") return withScore((a, b) => a.product.title.localeCompare(b.product.title));
  if (sort === "newest_added") return withScore((a, b) => new Date(b.product.created_at).getTime() - new Date(a.product.created_at).getTime());
  if (sort === "oldest_pending") return withScore((a, b) => new Date(a.index.oldestPendingAt || a.index.updatedAt).getTime() - new Date(b.index.oldestPendingAt || b.index.updatedAt).getTime());
  if (sort === "stage") return withScore((a, b) => String(a.index.currentVersion?.stage || a.product.status).localeCompare(String(b.index.currentVersion?.stage || b.product.status)));
  if (sort === "location") return withScore((a, b) => String(a.index.inventoryFields[0] || "").localeCompare(String(b.index.inventoryFields[0] || "")));
  if (sort === "due_soon") return withScore((a, b) => (a.index.dueStatus === "due_soon" ? 0 : 1) - (b.index.dueStatus === "due_soon" ? 0 : 1));
  if (sort === "overdue_first") return withScore((a, b) => (a.index.dueStatus === "overdue" ? 0 : 1) - (b.index.dueStatus === "overdue" ? 0 : 1));
  if (sort === "catalogue_readiness") return withScore((a, b) => rankCatalogue(a.index.cataloguePhotoStatus) - rankCatalogue(b.index.cataloguePhotoStatus));
  if (sort === "visual_readiness") return withScore((a, b) => rankVisual(a.index.visualReadiness) - rankVisual(b.index.visualReadiness));
  return withScore((a, b) => new Date(b.index.updatedAt).getTime() - new Date(a.index.updatedAt).getTime());
};

export function searchProductPassports(
  products: T.Product[],
  query = "",
  filters: ProductPassportSearchFilters = {},
  context: ProductPassportSearchContext = "global",
  data: ProductPassportSearchData = {},
  sort: ProductPassportSearchSort = "recently_updated",
): ProductPassportSearchResult[] {
  const hasQuery = Boolean(query.trim());
  const results = products
    .map((product) => {
      const index = getProductPassportSearchIndex(product, data);
      const { score, matchedFields } = scoreIndex(index, query, context);
      return { product, score, matchedFields, index };
    })
    .filter((result) => (!hasQuery || result.score > 0) && matchesFilters(result.index, filters));
  return sortResults(results, sort, hasQuery);
}

export function resolveProductByCode(products: T.Product[], code: string): T.Product | null {
  const normalized = code.toLowerCase();
  if (!normalized) return null;
  const matches=products.filter((product) => {
    const codes = getProductLabelCodes(product);
    return [product.id, product.barcode, product.palki_sku, product.business_product_code, product.barcode_value, product.supplier_item_code, product.supplier_code, product.designer_code, product.category_code, product.design_number, product.piece_serial, codes.productCode, codes.shortCode, codes.legacyBarcode, codes.barcodeValue]
      .some((value) => typeof value === "string" && value.toLowerCase() === normalized);
  });
  return matches.length===1 ? matches[0] : null;
}
