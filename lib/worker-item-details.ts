import {businessNamingParts, type ItemNamingRule} from '@/lib/threadflo/item-naming';
import type { ExternalParty, InventoryLocation, InventoryUnit, ItemMaster, Product, ProductVersion } from "@/lib/os-types";
import { generateBusinessProductCode, getCategoryMasterCode, getNextPieceSerial, getSupplierMasterCode, normalizeBusinessCodePart } from "@/lib/business-product-codes";

export type RecommendedAction = {
  key: string;
  label: string;
  reason: string;
  severity: "normal" | "warning" | "urgent";
  actionType: "open_form" | "run_action" | "open_details" | "edit_field";
  formKey?: string;
  prefill?: Record<string, unknown>;
  disabled?: boolean;
};

export type WorkerItemRecord = {
  product?: Product | null;
  item?: ItemMaster | null;
  version?: ProductVersion | null;
  inventoryUnit?: InventoryUnit | null;
  location?: InventoryLocation | null;
  supplier?: ExternalParty | null;
  invoiceLinked?: boolean;
  barcodeLabelPrinted?: boolean;
  hasOpenQcIssue?: boolean;
  activeJobDueDate?: string | null;
};

export type InternalItemCodePlan = {
  code: string | null;
  errors: string[];
  parts: {
    supplierCode: string;
    brandCode: string;
    categoryCode: string;
    designNumber: string;
    pieceSerial: string;
  };
};

export function normalizeSupplierItemCode(value?: string | null): string {
  return String(value || "").trim().toUpperCase().replace(/\s+/g, " ");
}

export function findItemBySupplierCode(items: ItemMaster[], supplierId?: string | null, supplierCode?: string | null) {
  const normalized = normalizeSupplierItemCode(supplierCode);
  if (!supplierId || !normalized) return null;
  return items.find((item) => item.supplier_id === supplierId && normalizeSupplierItemCode(item.supplier_item_code) === normalized) || null;
}

export function getItemGstRate(item?: Pick<ItemMaster, "notes"> | null): string {
  const match = item?.notes?.match(/GST\s*([\d.]+)/i);
  return match?.[1] || "";
}

export function withItemGstRate(item: Pick<ItemMaster, "notes">, rate: string): string {
  const cleaned = String(rate || "").trim().replace(/%/g, "");
  const base = String(item.notes || "").replace(/\bGST\s*[\d.]+%?/i, "").trim();
  return [base, cleaned ? `GST ${cleaned}%` : ""].filter(Boolean).join(" · ") || "";
}

function getDesignNumberFromItem(item: ItemMaster): string {
  return String(item.supplier_item_code || item.catalogue || item.party_item_name || '').trim();
}

export function buildInternalItemCodePlan({
  item,
  supplier,
  existingCodes,
  namingRule,
}: {
  item: ItemMaster;
  supplier?: ExternalParty | null;
  existingCodes: Array<string | null | undefined>;
  namingRule?: ItemNamingRule | null;
}): InternalItemCodePlan {
  const supplierCode = getSupplierMasterCode(supplier || (item.supplier_name ? { name: item.supplier_name, party_type: "supplier" } : null));
  const brandCode = normalizeBusinessCodePart(item.brand || "", 4);
  const categoryCode = item.category_code || getCategoryMasterCode(item.category, item.item_type);
  const designNumber = getDesignNumberFromItem(item);
  const pieceSerial = getNextPieceSerial({ supplierCode, designerCode: brandCode, categoryCode, designNumber, existingProductCodes: existingCodes });
  const generated = generateBusinessProductCode({
    namingRule,
    namingParts: namingRule ? businessNamingParts(namingRule,{whoId:supplier?.id || item.supplier_id,who:supplier?.name || item.supplier_name,product:item.category,design:item.supplier_item_code || item.catalogue || item.party_item_name,colour:item.colour}) : undefined,
    supplierCode,
    designerCode: brandCode,
    categoryCode,
    designNumber,
    pieceSerial,
    existingProductCodes: existingCodes,
    currentCode: item.business_item_code,
  });
  return {
    code: generated.errors.length ? null : generated.code,
    errors: generated.errors,
    parts: { supplierCode, brandCode, categoryCode, designNumber, pieceSerial },
  };
}

export function suggestItemBusinessCode(input: { item: ItemMaster; supplier?: ExternalParty | null; existingCodes: Array<string | null | undefined>; namingRule?: ItemNamingRule | null }): string {
  const plan = buildInternalItemCodePlan(input);
  return plan.code || "";
}

export function suggestItemBarcode(item: ItemMaster): string {
  return item.barcode || `UF-${item.id}`;
}

export function getAttentionActionLabel(key: string): string {
  switch (key) {
    case "repair_history":
      return "Repair";
    case "code":
      return "Generate code";
    case "barcode":
      return "Generate barcode";
    case "label":
      return "Print label";
    case "invoice":
      return "Link invoice";
    case "hsn":
      return "Add HSN";
    case "gst":
      return "Add GST";
    case "supplier_code":
      return "Add supplier code";
    case "location":
      return "View movements";
    case "stock":
      return "View history";
    case "production":
    case "overdue":
      return "Receive work";
    case "qc":
      return "Create correction";
    case "image":
      return "Upload image";
    default:
      return "Fix";
  }
}

export function hasRequiredBackendProductRecord(record: WorkerItemRecord) {
  const stockQuantity = Number(record.item?.current_stock_quantity ?? record.inventoryUnit?.quantity ?? record.version?.quantity ?? 0);
  return Boolean(record.product) || stockQuantity <= 0;
}

export function getItemNeedsAttention(record: WorkerItemRecord) {
  const needs: Array<{ key: string; label: string; severity: "normal" | "warning" | "urgent" }> = [];
  const stockQuantity = Number(record.item?.current_stock_quantity ?? record.inventoryUnit?.quantity ?? record.version?.quantity ?? 0);
  const status = String(record.product?.status || record.item?.status || "").toLowerCase();
  const dueDate = record.activeJobDueDate ? new Date(record.activeJobDueDate) : null;
  const overdue = dueDate ? dueDate.getTime() < Date.now() : false;

  if (!hasRequiredBackendProductRecord(record)) needs.push({ key: "repair_history", label: "Traceable item history needs repair", severity: "warning" });
  if (!record.item?.business_item_code && !record.product?.business_product_code) needs.push({ key: "code", label: "Code pending", severity: "warning" });
  if (!record.item?.barcode && !record.product?.barcode && !record.product?.barcode_value) needs.push({ key: "barcode", label: "Barcode missing", severity: "normal" });
  if ((record.item?.barcode || record.product?.barcode || record.product?.barcode_value) && !record.item?.label_printed && !record.product?.label_printed) needs.push({ key: "label", label: "Label not printed", severity: "normal" });
  if (!record.invoiceLinked) needs.push({ key: "invoice", label: "Purchase invoice not linked", severity: "warning" });
  if (!record.item?.hsn_sac) needs.push({ key: "hsn", label: "HSN/SAC missing", severity: "warning" });
  if (!getItemGstRate(record.item)) needs.push({ key: "gst", label: "GST missing", severity: "warning" });
  if (!record.item?.supplier_item_code && !record.product?.supplier_item_code) needs.push({ key: "supplier_code", label: "Supplier item code missing", severity: "normal" });
  if (!record.location && stockQuantity > 0) needs.push({ key: "location", label: "Current location missing", severity: "warning" });
  if (stockQuantity <= 0 && status !== "sold") needs.push({ key: "stock", label: "Stock is zero", severity: "warning" });
  if (status.includes("production") || status.includes("work")) needs.push({ key: "production", label: "Item is currently in production", severity: overdue ? "urgent" : "normal" });
  if (overdue) needs.push({ key: "overdue", label: "Production job is overdue", severity: "urgent" });
  if (record.hasOpenQcIssue) needs.push({ key: "qc", label: "QC or correction is pending", severity: "urgent" });
  if (!record.version?.photo_url) needs.push({ key: "image", label: "Item image missing", severity: "normal" });

  return needs;
}

export function getNextRecommendedAction(record: WorkerItemRecord): RecommendedAction {
  const needs = getItemNeedsAttention(record);
  const stockQuantity = Number(record.item?.current_stock_quantity ?? record.inventoryUnit?.quantity ?? record.version?.quantity ?? 0);
  const status = String(record.product?.status || record.item?.status || "").toLowerCase();

  if (!hasRequiredBackendProductRecord(record)) {
    return { key: "repair_history", label: "Repair item history", reason: "This stock-bearing item needs a linked traceable history record.", severity: "warning", actionType: "run_action" };
  }
  if (!record.item?.business_item_code && !record.product?.business_product_code) {
    return { key: "code", label: "Generate code", reason: "Internal product code has not been generated.", severity: "warning", actionType: "run_action" };
  }
  if (!record.item?.barcode && !record.product?.barcode && !record.product?.barcode_value) {
    return { key: "barcode", label: "Generate barcode", reason: "Barcode has not been generated from the internal code.", severity: "warning", actionType: "run_action" };
  }
  if (!record.barcodeLabelPrinted && (record.item?.barcode || record.product?.barcode || record.product?.barcode_value)) {
    return { key: "print_label", label: "Print label", reason: "Barcode exists but the physical label has not been printed.", severity: "normal", actionType: "run_action" };
  }
  if (!record.invoiceLinked) {
    return { key: "link_invoice", label: "Link purchase invoice", reason: "Purchase documentation is incomplete for this item.", severity: "warning", actionType: "open_form", formKey: "purchase_entry" };
  }
  if (!record.item?.hsn_sac) {
    return { key: "update_hsn", label: "Update HSN/GST", reason: "Tax fields should be complete before billing or return.", severity: "warning", actionType: "edit_field" };
  }
  if (!getItemGstRate(record.item)) {
    return { key: "update_gst", label: "Add GST", reason: "GST rate is missing for transaction forms.", severity: "warning", actionType: "edit_field" };
  }
  if (status.includes("production") || status.includes("work")) {
    return { key: "receive_work", label: "Receive job work", reason: "This item is currently issued for production work.", severity: needs.some((need) => need.key === "overdue") ? "urgent" : "normal", actionType: "open_form", formKey: "job_receive" };
  }
  if (record.hasOpenQcIssue) {
    return { key: "create_correction", label: "Create correction", reason: "QC needs to be resolved before the item moves forward.", severity: "urgent", actionType: "open_form", formKey: "job_issue" };
  }
  if (stockQuantity > 0 && !status.includes("ready") && !status.includes("sold")) {
    return { key: "create_job_issue", label: "Create job issue", reason: "The item has stock available for the next production step.", severity: "normal", actionType: "open_form", formKey: "job_issue" };
  }
  if (status.includes("ready")) {
    return { key: "start_sales_invoice", label: "Start sales invoice", reason: "This item is ready for sale.", severity: "normal", actionType: "open_form", formKey: "sales_invoice" };
  }
  return { key: "view_history", label: "View movement history", reason: "Review recent item movement before taking the next action.", severity: "normal", actionType: "open_details" };
}
