import type { PersonaRole } from "@/lib/persona-types";

const ownerOnlyActions = new Set([
  "approve_price",
  "approve_discount",
  "approve_rate_cut",
  "write_off",
  "transfer_approval",
]);

export function isMakerRole(role: PersonaRole): boolean {
  return ["karigar", "tailor", "dyer", "finisher"].includes(role);
}

export function isSupplierRole(role: PersonaRole): boolean {
  return ["supplier", "manufacturer"].includes(role);
}

export function canPerformAction(role: PersonaRole, actionName: string): boolean {
  if (["owner", "admin"].includes(role)) return true;
  if (ownerOnlyActions.has(actionName)) return false;
  if (role === "warehouse") {
    return ["receive", "issue", "transfer", "stock_search", "barcode", "quality_receive"].includes(actionName);
  }
  if (["designer", "production_manager"].includes(role)) {
    return ["issue", "receive", "quality_receive", "quote_rate", "transfer"].includes(actionName);
  }
  if (isMakerRole(role)) {
    return ["accept_job", "request_clarification", "mark_in_progress", "quote_rate", "mark_returned", "upload_return_photo"].includes(actionName);
  }
  if (role === "salesperson") {
    return ["show_product", "like_product", "reject_product", "sell", "request_discount", "alteration_request"].includes(actionName);
  }
  if (role === "accounts") {
    return ["review_gst", "export_report", "record_payment", "review_purchase", "review_jobwork_cost"].includes(actionName);
  }
  if (isSupplierRole(role)) {
    return ["respond_request", "view_payment"].includes(actionName);
  }
  return false;
}
