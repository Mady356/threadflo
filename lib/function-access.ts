import type { AppRole } from "@/lib/auth-types";

export const FUNCTION_KEYS = [
  // Purchase and intake
  "upload_invoice",
  "review_invoice",
  "supplier_item_mapping",
  "item_master_create",
  "item_master_edit",
  "purchase_entry",
  "invoice_review",
  "product_intake",
  "send_to_warehouse",
  "send_to_production",
  // Warehouse and inventory
  "scan_product",
  "print_barcode",
  "barcode_printing",
  "inward_stock",
  "godown_transfer",
  "branch_transfer",
  "stock_verification",
  "stock_adjustment",
  "mark_location_missing",
  // Production
  "create_job_issue",
  "job_issue",
  "assign_external_worker",
  "print_issue_slip",
  "receive_work",
  "job_receive",
  "qc_check",
  "create_correction",
  "upload_job_photo",
  "mark_work_blocked",
  "request_rate_approval",
  "submit_work",
  "upload_work_photo",
  // Sales
  "browse_sale_products",
  "sales_entry",
  "add_to_cart",
  "checkout",
  "customer_followup",
  "request_discount",
  "request_catalogue_photo",
  "show_similar_products",
  "alteration_request",
  "return_request",
  // Catalogue and taxonomy
  "upload_catalogue_photo",
  "edit_visual_fingerprint",
  "edit_taxonomy",
  "approve_catalogue_ready",
  "link_similar_products",
  // Owner and manager control
  "approve_discount",
  "approve_rate",
  "assign_task",
  "view_product_passport",
  "view_product_ledger",
  "view_person_passport",
  "view_analytics",
  "manage_people",
  "manage_permissions",
  "override_records",
  // External worker tracking
  "create_external_worker",
  "assign_work_to_external_worker",
  "view_external_worker_ledger",
  "edit_external_worker_rates",
  "record_external_worker_payment_later",
] as const;

export type FunctionKey = (typeof FUNCTION_KEYS)[number];
export type FunctionGrant = { function_key: FunctionKey; allowed: boolean };

export function functionGrantsFromPermissions(permissions?: Record<string, boolean> | null): FunctionGrant[] {
  if (!permissions) return [];
  return Object.entries(permissions)
    .filter(([key]) => (FUNCTION_KEYS as readonly string[]).includes(key))
    .map(([function_key, allowed]) => ({ function_key: function_key as FunctionKey, allowed }));
}

const operational: FunctionKey[] = [
  "scan_product",
  "print_barcode",
  "barcode_printing",
  "view_product_passport",
  "view_product_ledger",
];

export const ROLE_FUNCTION_PRESETS: Record<AppRole, FunctionKey[]> = {
  owner: [...FUNCTION_KEYS],
  admin: [...FUNCTION_KEYS],
  manager: [...FUNCTION_KEYS].filter((key) => !["manage_permissions", "override_records", "record_external_worker_payment_later"].includes(key)),
  // One kind of staff: they record purchases, production and sales. Approvals stay with managers.
  staff: [
    "upload_invoice", "review_invoice", "supplier_item_mapping", "item_master_create", "item_master_edit",
    "purchase_entry", "invoice_review", "product_intake", "send_to_warehouse", "send_to_production",
    "inward_stock", "godown_transfer",
    "create_job_issue", "job_issue", "assign_external_worker", "assign_work_to_external_worker",
    "print_issue_slip", "receive_work", "job_receive", "qc_check", "create_correction",
    "upload_job_photo", "upload_work_photo", "mark_work_blocked", "request_rate_approval", "submit_work",
    "view_external_worker_ledger",
    "browse_sale_products", "sales_entry", "add_to_cart", "checkout", "customer_followup", "request_discount",
    "request_catalogue_photo", "show_similar_products", "alteration_request", "return_request",
    ...operational,
  ],
  purchase: [
    "upload_invoice", "review_invoice", "supplier_item_mapping", "item_master_create", "item_master_edit",
    "purchase_entry", "invoice_review", "product_intake", "send_to_warehouse", "send_to_production",
    "inward_stock", "print_barcode", "barcode_printing", "godown_transfer", ...operational,
  ],
  production: [
    "create_job_issue", "job_issue", "assign_external_worker", "assign_work_to_external_worker",
    "print_issue_slip", "receive_work", "job_receive", "qc_check", "create_correction",
    "upload_job_photo", "upload_work_photo", "mark_work_blocked", "request_rate_approval", "submit_work",
    "godown_transfer", "print_barcode", "barcode_printing", "view_external_worker_ledger", ...operational,
  ],
  inventory: [
    "item_master_edit", "scan_product", "print_barcode", "barcode_printing", "inward_stock",
    "godown_transfer", "branch_transfer", "stock_verification", "stock_adjustment", "mark_location_missing", ...operational,
  ],
  sales: [
    "browse_sale_products", "sales_entry", "add_to_cart", "checkout", "customer_followup", "request_discount",
    "request_catalogue_photo", "show_similar_products", "alteration_request", "return_request",
    "view_product_passport", "view_product_ledger", "scan_product",
  ],
  viewer: ["view_product_passport", "view_product_ledger"],
};

export function getFunctionsForUser(role: AppRole | null | undefined, grants: FunctionGrant[] = []): FunctionKey[] {
  if (!role) return [];
  const allowed = new Set(ROLE_FUNCTION_PRESETS[role] || []);
  grants.forEach((grant) => grant.allowed ? allowed.add(grant.function_key) : allowed.delete(grant.function_key));
  return Array.from(allowed);
}

export function canAccessFunction(role: AppRole | null | undefined, functionKey: FunctionKey, grants: FunctionGrant[] = []) {
  return getFunctionsForUser(role, grants).includes(functionKey);
}
