import {
  demandLineKey,
  selectedDemand,
  type UnplannedOrder,
} from "./demand-planning";
import type { ProductionOrderItem } from "./orders";
import type { OrderAttachment } from "@/lib/threadflo/sales-order-attachments";
export type PlannedDemandRow = ReturnType<typeof selectedDemand>[number];
export type DemandExecution = {
  description: string;
  instructions: string;
  executionAttachments?: OrderAttachment[];
};
/** Group only a visual presentation. Distinct source rows, quantities,
 * revisions and original instruction/media authority are never merged. */
export function demandPresentationGroups(
  rows: PlannedDemandRow[],
  overrides: Record<string, DemandExecution>,
) {
  const groups = new Map<
    string,
    {
      key: string;
      rows: PlannedDemandRow[];
      quantity: number;
      execution: DemandExecution;
    }
  >();
  for (const row of rows) {
    const line = row.line,
      key = demandLineKey(row.order.id, line.id),
      execution = overrides[key] || {
        description: line.name,
        instructions: line.instructions || "",
      };
    const identity = JSON.stringify([
      line.kind,
      line.fulfilment,
      line.productId ?? null,
      line.code,
      line.name,
      line.colour,
      line.size ?? null,
      line.unit,
      line.instructions,
      line.instructionVersion,
      line.referenceAssets ?? [],
      line.attachments ?? [],
      execution.description,
      execution.instructions,
      execution.executionAttachments ?? [],
    ]);
    const old = groups.get(identity);
    if (old) {
      old.rows.push(row);
      old.quantity += row.quantity;
    } else
      groups.set(identity, {
        key,
        rows: [row],
        quantity: row.quantity,
        execution,
      });
  }
  return [...groups.values()];
}
/** Allocate a total only when its existing original-line quantities already
 * prove the same total; otherwise ask staff to edit each source explicitly. */
export function sameDemandTotal(rows: PlannedDemandRow[], quantity: number) {
  return (
    Number.isFinite(quantity) &&
    Math.round(rows.reduce((sum, row) => sum + row.quantity, 0) * 1000) ===
      Math.round(quantity * 1000)
  );
}
export function unplannedDemandForOrder(
  orders: UnplannedOrder[],
  source: string,
) {
  return orders.find(
    (order) => order.id === source && order.sourceKind === "order",
  );
}
export function createdDemandGroups(items: ProductionOrderItem[]) {
  const groups = new Map<
    string,
    { items: ProductionOrderItem[]; quantity: number }
  >();
  for (const item of items) {
    const source = item.instructions.sourceSnapshot;
    // No snapshot means no proof that independently allocated items match.
    const key = !source
      ? item.id
      : JSON.stringify([
          item.description,
          item.productId ?? null,
          item.unit,
          item.instructions.text,
          item.instructions.version,
          item.instructions.attachmentIds,
          item.instructions.executionAttachments ?? [],
          source.kind,
          source.fulfilment,
          source.productId,
          source.code,
          source.name,
          source.colour,
          source.size,
          source.unit,
          source.instructions,
          source.instructionVersion,
          source.referenceAssets ?? [],
          source.attachments ?? [],
        ]);
    const old = groups.get(key);
    if (old) {
      old.items.push(item);
      old.quantity += item.quantity;
    } else groups.set(key, { items: [item], quantity: item.quantity });
  }
  return [...groups.values()];
}
