import { insertRow, requireFields, selectRows, updateRows } from "@/services/db";
import { logEvent } from "@/services/eventService";

export async function createInventoryUnit(input: Record<string, unknown>) {
  requireFields(input, ["product_id", "company_entity_id", "location_id", "quantity"], "Inventory unit");
  return insertRow("inventory_units", { status: "in_stock", metadata: {}, ...input }, "iu");
}

export async function moveInventory(input: Record<string, unknown>) {
  requireFields(input, ["business_group_id", "product_id", "movement_type", "quantity"], "Inventory movement");
  const movement = await insertRow("inventory_movements", input, "mov");
  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (input.to_entity_id) patch.current_entity_id = input.to_entity_id;
  if (input.to_location_id) patch.current_location_id = input.to_location_id;
  await updateRows("products", { id: input.product_id }, patch);
  await logEvent({ business_group_id: String(input.business_group_id), entity_type: "inventory_movement", entity_id: String(movement.id), event_type: "inventory_moved", actor_user_id: input.created_by as string, source: "inventory_service", raw_payload: input, normalized_payload: { movement_type: input.movement_type, product_id: input.product_id }, notes: "Append-only inventory movement recorded" });
  return movement;
}

export async function getStockByLocation(locationId?: string) {
  return locationId ? selectRows("inventory_units", { location_id: locationId }) : selectRows("stock_by_location_view");
}

export async function getProductCurrentLocation(productId: string) {
  const rows = await selectRows("product_current_status_view", { product_id: productId });
  return rows[0] ?? null;
}

export async function getInventoryMovementHistory(productId: string) {
  return selectRows("inventory_movements", { product_id: productId });
}

export const inventoryService = { createInventoryUnit, moveInventory, getStockByLocation, getProductCurrentLocation, getInventoryMovementHistory };
