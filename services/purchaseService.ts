import { businessToday } from "@/lib/threadflo/business-calendar";
import { insertRow, requireFields, selectRows, updateRows } from "@/services/db";
import { logEvent } from "@/services/eventService";
import { createProduct } from "@/services/productService";
import { createInventoryUnit, moveInventory } from "@/services/inventoryService";
import { createAccountingTransaction } from "@/services/financeService";

export async function createPurchaseEntry(input: Record<string, unknown>) {
  requireFields(input, ["business_group_id", "company_entity_id", "supplier_id"], "Purchase entry");
  const purchase = await insertRow("purchase_entries", { status: "pending_review", ...input }, "pur");
  await logEvent({ business_group_id: String(input.business_group_id), entity_type: "purchase_entry", entity_id: String(purchase.id), event_type: "purchase_entry_created", actor_user_id: input.created_by as string, source: "purchase_service", raw_payload: input, normalized_payload: purchase, notes: "Purchase entry created from invoice/manual inward" });
  return purchase;
}

export async function addPurchaseLineItem(input: Record<string, unknown>) {
  requireFields(input, ["purchase_entry_id", "raw_description", "quantity"], "Purchase line item");
  return insertRow("purchase_line_items", { review_status: "unresolved", is_new_product: false, metadata: {}, ...input }, "pli");
}

export async function linkLineItemToProduct(lineItemId: string, productId: string) {
  return updateRows("purchase_line_items", { id: lineItemId }, { product_id: productId, review_status: "linked" });
}

export async function createProductFromLineItem(lineItemId: string, productInput: Record<string, unknown>) {
  const product = await createProduct(productInput);
  await updateRows("purchase_line_items", { id: lineItemId }, { product_id: product.id, is_new_product: true, review_status: "new_product_created" });
  return product;
}

export async function confirmPurchaseEntry(purchaseId: string, actor_user_id?: string) {
  const purchases = await selectRows<Record<string, unknown>>("purchase_entries", { id: purchaseId });
  const purchase = purchases[0];
  if (!purchase) throw new Error("Purchase entry not found");
  const lines = await selectRows<Record<string, unknown>>("purchase_line_items", { purchase_entry_id: purchaseId });
  if (!lines.length) throw new Error("Purchase confirmation requires at least one line item");
  const unresolved = lines.filter((line) => line.review_status === "unresolved");
  if (unresolved.length) throw new Error("Unresolved line items must be reviewed before confirmation");
  await updateRows("purchase_entries", { id: purchaseId }, { status: "confirmed", reviewed_by: actor_user_id, reviewed_at: new Date().toISOString(), updated_at: new Date().toISOString() });
  await Promise.all(lines.filter((line) => line.product_id).map(async (line) => {
    await createInventoryUnit({ product_id: line.product_id, company_entity_id: purchase.company_entity_id, location_id: purchase.default_location_id || purchase.current_location_id, quantity: line.quantity, sku: line.internal_code, cost_price: line.rate, received_date: purchase.invoice_date });
    await moveInventory({ business_group_id: purchase.business_group_id, product_id: line.product_id, to_entity_id: purchase.company_entity_id, movement_type: "inward", quantity: line.quantity, reason: "Purchase confirmed", related_entity_type: "purchase_entry", related_entity_id: purchaseId, created_by: actor_user_id });
  }));
  await createAccountingTransaction({ business_group_id: purchase.business_group_id, company_entity_id: purchase.company_entity_id, transaction_type: "purchase", related_entity_type: "purchase_entry", related_entity_id: purchaseId, transaction_date: purchase.invoice_date || businessToday(), amount: purchase.total || 0, gst_fields: { raw_purchase_id: purchaseId }, export_status: "not_exported", warning_status: purchase.gstin_supplier ? "clear" : "needs_review" });
  await logEvent({ business_group_id: String(purchase.business_group_id), entity_type: "purchase_entry", entity_id: purchaseId, event_type: "purchase_confirmed", actor_user_id, source: "purchase_service", raw_payload: { purchase, lines }, normalized_payload: { status: "confirmed" }, notes: "Purchase confirmed, inventory/accounting side effects created" });
}

export const purchaseService = { createPurchaseEntry, addPurchaseLineItem, confirmPurchaseEntry, linkLineItemToProduct, createProductFromLineItem };
