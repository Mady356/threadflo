/**
 * Satvaseekr OS platform catalog.
 * Defines the ERP-style module tabs, the worker-facing form catalog, Master
 * sections, and pinned/recent form persistence for the /os routes.
 * Forms marked "later" are visible as placeholders but never clickable —
 * only implemented routes are navigable.
 */

import type { FunctionKey } from "@/lib/function-access";
import type { OperationalFormKey } from "@/lib/operational-form-registry";

export type OSModuleKey = "master" | "purchase" | "inventory" | "production" | "sales" | "accounts" | "reports";
export type OSFormStatus = "available" | "later";

export type OSFormDefinition = {
  key: string;
  label: string;
  description: string;
  module: OSModuleKey;
  href: string;
  requiredFunctions: FunctionKey[];
  status: OSFormStatus;
  /** Link into the operational form registry / submission pipeline when one exists. */
  operationalFormKey?: OperationalFormKey;
};

/** The five OS top-navigation modules. Accounts/reports stay out of the worker OS. */
export const OS_MODULES: Array<{ key: OSModuleKey; label: string }> = [
  { key: "master", label: "Master" },
  { key: "purchase", label: "Purchase" },
  { key: "inventory", label: "Inventory" },
  { key: "production", label: "Production" },
  { key: "sales", label: "Sales" },
];

export const OS_FORM_CATALOG: OSFormDefinition[] = [
  // Purchase
  { key: "purchase_entry", label: "Purchase Entry", description: "Enter a supplier invoice and inward its product lines.", module: "purchase", href: "/purchase?tab=purchases", requiredFunctions: ["purchase_entry"], status: "available", operationalFormKey: "purchase_entry" },
  { key: "invoice_upload", label: "Invoice Upload", description: "Upload a supplier invoice photo/PDF for AI reading.", module: "purchase", href: "/purchase/inventory-master", requiredFunctions: ["upload_invoice"], status: "available" },
  { key: "invoice_review", label: "Invoice Review", description: "Review extracted invoice lines and map product passports.", module: "purchase", href: "/purchase?tab=purchases", requiredFunctions: ["invoice_review", "review_invoice"], status: "available", operationalFormKey: "invoice_review" },
  { key: "supplier_item_mapping", label: "Supplier Item Mapping", description: "Map supplier item codes to Item Masters and passports.", module: "purchase", href: "/inventory?tab=item-master", requiredFunctions: ["supplier_item_mapping"], status: "available" },
  { key: "product_intake", label: "Product Intake", description: "Photograph and intake new physical products.", module: "purchase", href: "/purchase?open=product", requiredFunctions: ["product_intake"], status: "available" },
  { key: "purchase_return", label: "Purchase Return", description: "Return goods to a supplier with a debit reference.", module: "purchase", href: "/purchase/purchase-returns", requiredFunctions: ["purchase_entry"], status: "available" },
  // Inventory
  { key: "barcode_printing", label: "Barcode Printing", description: "Print traceable labels for physical products.", module: "inventory", href: "/print/barcodes", requiredFunctions: ["print_barcode", "barcode_printing"], status: "available", operationalFormKey: "barcode_printing" },
  { key: "inward_stock", label: "Inward Stock", description: "Record stock arriving into a godown/location.", module: "inventory", href: "/inventory", requiredFunctions: ["inward_stock"], status: "available" },
  { key: "godown_transfer", label: "Godown Transfer", description: "Move stock between controlled locations.", module: "inventory", href: "/production/godown-transfer", requiredFunctions: ["godown_transfer"], status: "available", operationalFormKey: "godown_transfer" },
  { key: "branch_transfer", label: "Branch Transfer", description: "Move stock between branches/entities.", module: "inventory", href: "/transfer", requiredFunctions: ["branch_transfer"], status: "available" },
  { key: "stock_verification", label: "Physical Stock Verification", description: "Verify physical stock against system records.", module: "inventory", href: "/inventory", requiredFunctions: ["stock_verification"], status: "available" },
  { key: "opening_stock", label: "Opening Stock", description: "Record opening stock balances.", module: "inventory", href: "/inventory", requiredFunctions: ["stock_adjustment"], status: "later" },
  { key: "closing_stock", label: "Closing Stock", description: "Record closing stock balances.", module: "inventory", href: "/inventory", requiredFunctions: ["stock_adjustment"], status: "later" },
  { key: "stock_adjustment", label: "Stock Adjustment", description: "Adjust stock with an authorised reason.", module: "inventory", href: "/inventory", requiredFunctions: ["stock_adjustment"], status: "later" },
  // Production / Job Work
  { key: "job_issue", label: "Job Issue", description: "Issue products/material to production work.", module: "production", href: "/production/job-issue", requiredFunctions: ["job_issue", "create_job_issue"], status: "available", operationalFormKey: "job_issue" },
  { key: "assign_external_worker", label: "Assign External Worker", description: "Assign work to a karigar, dyer, tailor, or jobber.", module: "production", href: "/production/job-issue", requiredFunctions: ["assign_external_worker"], status: "available" },
  { key: "print_issue_slip", label: "Print / Share Issue Slip", description: "Print or share the slip for an issued job.", module: "production", href: "/production", requiredFunctions: ["print_issue_slip"], status: "available" },
  { key: "job_receive", label: "Job Receive", description: "Receive completed work back from a worker.", module: "production", href: "/production/job-receive", requiredFunctions: ["job_receive", "receive_work"], status: "available", operationalFormKey: "job_receive" },
  { key: "qc_check", label: "QC Check", description: "Record a production quality decision.", module: "production", href: "/production/qc-correction", requiredFunctions: ["qc_check"], status: "available", operationalFormKey: "qc_check" },
  { key: "correction_rework", label: "Correction / Rework", description: "Send failed work back for correction.", module: "production", href: "/production/qc-correction", requiredFunctions: ["create_correction"], status: "available" },
  { key: "consume_material", label: "Consume Material", description: "Record material consumed during production.", module: "production", href: "/production", requiredFunctions: ["job_issue"], status: "later" },
  { key: "upload_job_photo", label: "Upload Job Photo", description: "Attach a work-in-progress photo to a job.", module: "production", href: "/production", requiredFunctions: ["upload_job_photo"], status: "available" },
  // Sales
  { key: "product_search", label: "Product Search", description: "Find or scan a product to open its Passport.", module: "sales", href: "/scan", requiredFunctions: ["scan_product", "browse_sale_products", "view_product_passport"], status: "available" },
  { key: "customer_search", label: "Customer Search", description: "Look up a customer passport and history.", module: "sales", href: "/customers", requiredFunctions: ["customer_followup", "add_to_cart"], status: "available" },
  { key: "open_cart", label: "Open Cart", description: "Open the active customer cart.", module: "sales", href: "/sales?view=cart", requiredFunctions: ["add_to_cart", "checkout"], status: "available" },
  { key: "sales_entry", label: "Sales Entry", description: "Record a sale directly.", module: "sales", href: "/sales/record-sale", requiredFunctions: ["sales_entry"], status: "available" },
  { key: "add_to_cart", label: "Add to Cart", description: "Add a sale-ready product to a customer cart.", module: "sales", href: "/sales?view=browse", requiredFunctions: ["add_to_cart"], status: "available", operationalFormKey: "add_to_cart" },
  { key: "checkout", label: "Checkout", description: "Complete a sale from the active cart.", module: "sales", href: "/sales?view=cart", requiredFunctions: ["checkout"], status: "available", operationalFormKey: "checkout" },
  { key: "customer_followup", label: "Customer Follow-up", description: "Track and follow up customer conversations.", module: "sales", href: "/customers", requiredFunctions: ["customer_followup"], status: "available" },
  { key: "request_discount", label: "Request Discount", description: "Ask for discount approval on a product.", module: "sales", href: "/sales/discount-approval", requiredFunctions: ["request_discount"], status: "available" },
  { key: "request_catalogue_photo", label: "Request Catalogue Photo", description: "Request an approved catalogue photo for a product.", module: "sales", href: "/sales/catalogue", requiredFunctions: ["request_catalogue_photo"], status: "available" },
  { key: "alteration_request", label: "Alteration Request", description: "Record an alteration for a sold product.", module: "sales", href: "/sales/alterations", requiredFunctions: ["alteration_request"], status: "available" },
  { key: "sales_return", label: "Sales Return", description: "Record a customer return.", module: "sales", href: "/sales/sales-returns", requiredFunctions: ["return_request"], status: "available" },
  // Accounts (later — no fake accounting data)
  { key: "journal_entry", label: "Journal Entry", description: "Record a manual accounting journal entry.", module: "accounts", href: "/accounting", requiredFunctions: ["view_analytics"], status: "later" },
  { key: "payment", label: "Payment", description: "Record an outgoing payment.", module: "accounts", href: "/accounting", requiredFunctions: ["view_analytics"], status: "later" },
  { key: "receipt", label: "Receipt", description: "Record an incoming receipt.", module: "accounts", href: "/accounting", requiredFunctions: ["view_analytics"], status: "later" },
  { key: "supplier_payment", label: "Supplier Payment", description: "Record payments to suppliers.", module: "accounts", href: "/accounting", requiredFunctions: ["view_analytics"], status: "later" },
  { key: "karigar_payment", label: "Karigar Payment", description: "Record payments to external workers.", module: "accounts", href: "/accounting", requiredFunctions: ["record_external_worker_payment_later"], status: "later" },
  { key: "gst_reports", label: "GST Reports", description: "GST summaries and export files.", module: "accounts", href: "/gst", requiredFunctions: ["view_analytics"], status: "later" },
];

export type OSMasterSection = {
  key: string;
  label: string;
  description: string;
  href: string;
  requiredFunctions: FunctionKey[];
  status: OSFormStatus;
};

export const OS_MASTER_SECTIONS: OSMasterSection[] = [
  { key: "item_master", label: "Item Master", description: "Items, supplier codes, HSN, units, rates, taxonomy, and stock settings. Central to product entry.", href: "/inventory?tab=item-master", requiredFunctions: ["item_master_edit", "item_master_create"], status: "available" },
  { key: "supplier_master", label: "Supplier / Party Master", description: "Suppliers, manufacturers, GSTIN, and known code prefixes.", href: "/profiles/suppliers", requiredFunctions: ["view_person_passport", "purchase_entry"], status: "available" },
  { key: "customer_master", label: "Customer Master", description: "Customer passports, preferences, and contact details.", href: "/profiles/customers", requiredFunctions: ["view_person_passport", "customer_followup"], status: "available" },
  { key: "designer_master", label: "Designer Master", description: "Designers and their design codes.", href: "/profiles", requiredFunctions: ["view_person_passport"], status: "available" },
  { key: "external_worker_master", label: "External Worker Master", description: "Karigars, dyers, tailors, finishers, jobbers — assignable work profiles.", href: "/profiles/karigars", requiredFunctions: ["view_external_worker_ledger", "assign_external_worker"], status: "available" },
  { key: "job_category_master", label: "Job Category Master", description: "Work types and job categories for production.", href: "/vocabulary", requiredFunctions: ["manage_people"], status: "later" },
  { key: "location_master", label: "Godown / Location Master", description: "Godowns, racks, and stock locations.", href: "/inventory", requiredFunctions: ["godown_transfer", "inward_stock"], status: "available" },
  { key: "taxonomy_master", label: "Design / Taxonomy Master", description: "Fabric, colour, work-style, and design vocabulary.", href: "/vocabulary", requiredFunctions: ["edit_taxonomy"], status: "available" },
];

export function osFormsForModule(module: OSModuleKey) {
  return OS_FORM_CATALOG.filter((form) => form.module === module);
}

export function canUseOSForm(form: Pick<OSFormDefinition, "requiredFunctions">, functionAccess: FunctionKey[]) {
  const allowed = new Set(functionAccess);
  return form.requiredFunctions.some((key) => allowed.has(key));
}

export function allowedOSForms(functionAccess: FunctionKey[]) {
  return OS_FORM_CATALOG.filter((form) => canUseOSForm(form, functionAccess));
}

export function allowedOSModules(functionAccess: FunctionKey[]) {
  const allowed = new Set(functionAccess);
  return OS_MODULES.filter((module) => {
    if (module.key === "master") return OS_MASTER_SECTIONS.some((section) => section.requiredFunctions.some((key) => allowed.has(key)));
    return osFormsForModule(module.key).some((form) => canUseOSForm(form, functionAccess));
  });
}

// ---------------------------------------------------------------------------
// Pinned + recent forms (worker-customisable convenience, not authority).
// ---------------------------------------------------------------------------

const pinnedKey = (userId: string) => `satvaseekr-os-pinned-forms-${userId}`;
const recentKey = (userId: string) => `satvaseekr-os-recent-forms-${userId}`;

export function loadPinnedFormKeys(userId: string): string[] | null {
  try {
    const raw = window.localStorage.getItem(pinnedKey(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((value) => typeof value === "string") : null;
  } catch {
    return null;
  }
}

export function savePinnedFormKeys(userId: string, keys: string[]) {
  try {
    window.localStorage.setItem(pinnedKey(userId), JSON.stringify(keys));
  } catch {
    // Pinning is a convenience; ignore storage failures.
  }
}

export const MAX_PINNED_FORMS = 12;
export const RECOMMENDED_PINNED_FORMS = 8;

/** Role-appropriate default pins so each worker's first OS view already fits their job. */
const DEFAULT_PINS_BY_DASHBOARD: Record<string, string[]> = {
  sales_dashboard: ["product_search", "customer_search", "add_to_cart", "open_cart", "checkout", "customer_followup", "request_discount", "alteration_request", "sales_return"],
  purchase_dashboard: ["purchase_entry", "invoice_upload", "invoice_review", "supplier_item_mapping", "product_intake", "purchase_return"],
  warehouse_dashboard: ["barcode_printing", "inward_stock", "godown_transfer", "stock_verification", "branch_transfer"],
  production_manager_dashboard: ["job_issue", "assign_external_worker", "job_receive", "qc_check", "correction_rework", "print_issue_slip"],
};

export function defaultPinnedFormKeys(forms: OSFormDefinition[], dashboardType?: string | null): string[] {
  const available = forms.filter((form) => form.status === "available");
  const preset = dashboardType ? DEFAULT_PINS_BY_DASHBOARD[dashboardType] : null;
  if (preset) {
    const keys = preset.filter((key) => available.some((form) => form.key === key));
    if (keys.length) return keys;
  }
  return available.slice(0, RECOMMENDED_PINNED_FORMS).map((form) => form.key);
}

export function loadRecentFormKeys(userId: string): string[] {
  try {
    const raw = window.localStorage.getItem(recentKey(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((value) => typeof value === "string") : [];
  } catch {
    return [];
  }
}

export function recordRecentFormKey(userId: string, formKey: string) {
  try {
    const current = loadRecentFormKeys(userId).filter((key) => key !== formKey);
    window.localStorage.setItem(recentKey(userId), JSON.stringify([formKey, ...current].slice(0, 8)));
  } catch {
    // Recency tracking is best-effort.
  }
}

/** Alias: forms the worker may discover in the OS form library (function-gated). */
export function getAvailableOperationalForms(functionAccess: FunctionKey[]) {
  return allowedOSForms(functionAccess).filter((form) => form.status === "available");
}

export function getPinnedFormsForUser(userId: string, functionAccess: FunctionKey[], dashboardType?: string | null) {
  const available = getAvailableOperationalForms(functionAccess);
  const stored = loadPinnedFormKeys(userId);
  const keys = (stored || defaultPinnedFormKeys(available, dashboardType)).filter((key) => available.some((form) => form.key === key));
  return keys.map((key) => available.find((form) => form.key === key)).filter((form): form is OSFormDefinition => Boolean(form));
}

export function savePinnedFormsForUser(userId: string, keys: string[]) {
  savePinnedFormKeys(userId, keys);
}

export function reorderPinnedForms(keys: string[], sourceKey: string, targetKey: string) {
  if (sourceKey === targetKey) return keys;
  const next = keys.filter((key) => key !== sourceKey);
  const targetIndex = next.indexOf(targetKey);
  if (targetIndex < 0) return keys;
  next.splice(targetIndex, 0, sourceKey);
  return next;
}
