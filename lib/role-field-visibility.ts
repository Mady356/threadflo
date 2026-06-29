import type { FinancialRecord } from "@/lib/os-foundation-types";
import type { ProductTrackingState, TrackingRole } from "@/lib/os-foundation-types";
import type * as T from "@/lib/os-types";

const SENSITIVE_PRODUCT_FIELDS = new Set([
  "supplier_cost",
  "purchase_rate",
  "karigar_rate",
  "margin",
  "supplier_payment_due",
  "worker_payment_due",
  "owner_notes",
  "discount_approval",
  "private_customer_notes",
  "financial_records",
  "internal_qc_notes",
  "cost_price",
]);

const WAREHOUSE_ALLOWED = new Set([
  "product_name",
  "business_product_code",
  "barcode_value",
  "current_location",
  "quantity",
  "unit",
  "movement_history",
  "label_status",
  "supplier_item_code",
]);

const SALES_ALLOWED = new Set([
  "product_name",
  "business_product_code",
  "supplier_item_code",
  "selling_price",
  "availability",
  "catalogue_readiness",
  "customer_facing_image",
  "customer_notes",
  "current_location",
  "lifecycle_stage",
]);

const PRODUCTION_ALLOWED = new Set([
  "product_name",
  "business_product_code",
  "supplier_item_code",
  "assigned_product",
  "job_issue",
  "work_type",
  "instructions",
  "due_date",
  "qc_status",
  "current_responsibility_label",
]);

export function canViewField(role: TrackingRole, fieldName: string): boolean {
  if (["owner", "admin"].includes(role)) return true;
  if (role === "manager") return !["owner_notes", "private_customer_notes"].includes(fieldName);
  if (role === "purchase") return !["private_customer_notes", "margin"].includes(fieldName);
  if (role === "warehouse") return WAREHOUSE_ALLOWED.has(fieldName) || !SENSITIVE_PRODUCT_FIELDS.has(fieldName);
  if (role === "sales") return SALES_ALLOWED.has(fieldName) && !SENSITIVE_PRODUCT_FIELDS.has(fieldName);
  if (role === "production" || role === "karigar" || role === "designer") {
    return PRODUCTION_ALLOWED.has(fieldName) && !SENSITIVE_PRODUCT_FIELDS.has(fieldName);
  }
  if (role === "viewer") return !SENSITIVE_PRODUCT_FIELDS.has(fieldName);
  return !SENSITIVE_PRODUCT_FIELDS.has(fieldName);
}

export function filterProductForRole(state: ProductTrackingState, role: TrackingRole): Partial<ProductTrackingState> {
  const visible = getVisibleProductFields(role);
  return {
    ...state,
    visible_fields_for_role: visible,
    owner_attention_items: canViewField(role, "owner_notes") ? state.owner_attention_items : state.owner_attention_items.filter((item) => !["discount_approval_requested", "payment_due"].includes(item.reason)),
  };
}

export function filterFinancialRecordForRole(record: FinancialRecord, role: TrackingRole): FinancialRecord | null {
  if (["owner", "admin", "manager", "purchase"].includes(role)) return record;
  if (role === "sales" && record.record_type === "sale") return record;
  if (role === "production" && record.record_type === "worker_rate") {
    return {
      ...record,
      quoted_amount: canViewField(role, "karigar_rate") ? record.quoted_amount : null,
      agreed_amount: canViewField(role, "karigar_rate") ? record.agreed_amount : null,
      final_amount: canViewField(role, "karigar_rate") ? record.final_amount : null,
    };
  }
  return null;
}

export function getVisibleProductFields(role: TrackingRole): string[] {
  const base = [
    "product_name",
    "business_product_code",
    "supplier_item_code",
    "lifecycle_stage",
    "current_location",
    "current_responsibility_label",
    "next_action",
    "owner_attention_items",
  ];
  if (["owner", "admin"].includes(role)) {
    return [...base, ...Array.from(SENSITIVE_PRODUCT_FIELDS), "financial_records", "margin", "purchase_rate", "karigar_rate"];
  }
  if (role === "warehouse") return [...base, "barcode_value", "quantity", "unit", "label_status", "movement_history"];
  if (role === "sales") return [...base, "selling_price", "availability", "catalogue_readiness", "customer_facing_image", "customer_notes"];
  if (role === "production" || role === "karigar" || role === "designer") return [...base, "job_issue", "work_type", "instructions", "due_date", "qc_status"];
  if (role === "purchase") return [...base, "purchase_rate", "supplier_payment_due", "invoice_status"];
  return base.filter((field) => canViewField(role, field));
}
