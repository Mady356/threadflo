import { insertRow, requireFields, selectRows, updateRows } from "@/services/db";
import { createAccountingTransaction } from "@/services/financeService";
import { moveInventory } from "@/services/inventoryService";
import { logEvent } from "@/services/eventService";

export async function recordCustomerInteraction(input: Record<string, unknown>) {
  requireFields(input, ["business_group_id", "product_id", "salesperson_id", "interaction_type"], "Customer interaction");
  const interaction = await insertRow("customer_interactions", input, "ci");
  await logEvent({ business_group_id: String(input.business_group_id), entity_type: "customer_interaction", entity_id: String(interaction.id), event_type: `customer_${input.interaction_type}`, actor_user_id: input.salesperson_id as string, source: "sales_service", raw_payload: input, normalized_payload: { product_id: input.product_id, interaction_type: input.interaction_type }, notes: "Customer interaction captured from visual catalogue" });
  return interaction;
}

export async function createSaleEntry(input: Record<string, unknown>) {
  requireFields(input, ["business_group_id", "company_entity_id", "salesperson_id"], "Sale entry");
  return insertRow("sale_entries", { status: "draft", ...input }, "sale");
}

export async function confirmSale(saleId: string, actor_user_id?: string) {
  const sales = await selectRows<Record<string, unknown>>("sale_entries", { id: saleId });
  const sale = sales[0];
  if (!sale) throw new Error("Sale not found");
  const lines = await selectRows<Record<string, unknown>>("sale_line_items", { sale_entry_id: saleId });
  if (!lines.length) throw new Error("Sale confirmation requires line items");
  await updateRows("sale_entries", { id: saleId }, { status: "confirmed", updated_at: new Date().toISOString() });
  await Promise.all(lines.map((line) => moveInventory({ business_group_id: sale.business_group_id, product_id: line.product_id, component_id: line.component_id, movement_type: "sale", quantity: line.quantity, related_entity_type: "sale_entry", related_entity_id: saleId, created_by: actor_user_id })));
  await createAccountingTransaction({ business_group_id: sale.business_group_id, company_entity_id: sale.company_entity_id, transaction_type: "sale", related_entity_type: "sale_entry", related_entity_id: saleId, transaction_date: sale.sale_date, amount: sale.total || 0, gst_fields: { sale_id: saleId }, export_status: "not_exported", warning_status: "clear" });
}

export async function handleReturn(input: Record<string, unknown>) {
  requireFields(input, ["business_group_id", "product_id", "quantity"], "Return");
  return moveInventory({ ...input, movement_type: "return" });
}

export const salesService = { recordCustomerInteraction, createSaleEntry, confirmSale, handleReturn };
