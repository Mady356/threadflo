import { canAccessFunction, type FunctionKey } from "@/lib/function-access";
import type { ShareIntent, ShareSourceType } from "./types";

/**
 * Who may export what. One table used by the server (authoritative) and the
 * UI (to hide options that would be refused). Viewing a record is not enough:
 * exporting needs the working permission for that module. Viewers can't export.
 */
const RULES: Record<ShareSourceType, { any: FunctionKey[]; intents: ShareIntent[] }> = {
  purchase: { any: ["purchase_entry", "review_invoice", "invoice_review"], intents: ["original", "document", "photos", "record_link"] },
  sale: { any: ["sales_entry", "checkout"], intents: ["document", "photos", "record_link", "summary"] },
  production_job: { any: ["print_issue_slip"], intents: ["document", "record_link"] },
  product: { any: ["browse_sale_products", "item_master_edit", "show_similar_products"], intents: ["photos", "summary", "record_link"] },
  stock_view: { any: ["scan_product", "browse_sale_products", "item_master_edit"], intents: ["summary", "record_link"] },
  report: { any: ["view_analytics"], intents: ["document", "record_link"] },
};

type Role = Parameters<typeof canAccessFunction>[0];

export function canShare(role: Role, source: ShareSourceType, intent: ShareIntent) {
  const rule = RULES[source];
  if (!rule || !rule.intents.includes(intent)) return false;
  return rule.any.some((key) => canAccessFunction(role, key));
}

/** Selling price may be included in customer-facing product shares only for people who sell. Costs never. */
export function canShareSellingPrice(role: Role) {
  return canAccessFunction(role, "sales_entry") || canAccessFunction(role, "browse_sale_products");
}

export const SHARE_SOURCES = Object.keys(RULES) as ShareSourceType[];
export const SHARE_INTENTS: ShareIntent[] = ["document", "original", "photos", "record_link", "summary"];

/** Whether to show a Share control at all for this source (the server still decides each export). */
export function canShareAny(role: Role, source: ShareSourceType) {
  return SHARE_INTENTS.some((intent) => canShare(role, source, intent));
}

export function canShareWholesalePrice(role: Role) {
  return role === "owner" || role === "admin" || role === "manager";
}
