import type { SalesOrderLine } from "@/lib/threadflo/sales-order";
import { quantityUnit } from "@/lib/threadflo/quantity-unit";
import type { OrderAttachment } from "@/lib/threadflo/sales-order-attachments";
import { validPlanExecutionAttachments } from "./pending-plan-media";

export type UnplannedOrder = {
  id: string;
  sourceKind: "order" | "visit";
  reference?: string;
  revision: number;
  customer: string;
  neededBy?: string;
  lines: (SalesOrderLine & {
    unplanned?: number;
    planned?: number;
    needed?: number;
  })[];
};
export type DemandSelection = {
  orderId: string;
  lineId: string;
  revision: number;
  quantity: number;
  instructions?: string;
  description?: string;
  executionAttachments?: OrderAttachment[];
};
export type DemandPlanRequest = {
  entity: string;
  operationId: string;
  name: string;
  workType: string;
  due: string;
  /** Optional plan preference. It does not create or assign a physical JI. */
  preferredWorkerId?: string;
  planLines: DemandSelection[];
};
export function demandLineKey(orderId: string, lineId: string) {
  return `${orderId}:${lineId}`;
}
/** Match the command's conservative compatibility rule. This never merges the
 * allocations or assumes different customers have identical instructions. */
export function demandCompatibility(line: UnplannedOrder["lines"][number]) {
  return `${line.productId || line.code?.trim().toLowerCase() || line.name.trim().toLowerCase()}:${line.unit}`;
}
export function selectedDemand(
  orders: UnplannedOrder[],
  selected: Record<string, number>,
) {
  return orders
    .filter((order) => order.sourceKind === "order")
    .flatMap((order) =>
      order.lines
        .filter(
          (line) => selected[demandLineKey(order.id, line.id)] !== undefined,
        )
        .map((line) => ({
          order,
          line,
          quantity: selected[demandLineKey(order.id, line.id)],
        })),
    );
}
export function validateDemandPlan(
  request: DemandPlanRequest,
  orders?: UnplannedOrder[],
) {
  const uuid =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  if (
    !uuid.test(request.entity) ||
    !uuid.test(request.operationId) ||
    !request.name.trim() ||
    request.name.length > 200 ||
    !request.workType.trim() ||
    request.workType.length > 120 ||
    !/^$|^\d{4}-\d{2}-\d{2}$/.test(request.due) ||
    (request.preferredWorkerId !== undefined &&
      !uuid.test(request.preferredWorkerId)) ||
    !request.planLines.length ||
    request.planLines.length > 100
  )
    throw Error("Review the plan name, work type and source lines.");
  const keys = new Set<string>();
  let compatibility: string | undefined;
  for (const row of request.planLines) {
    const key = demandLineKey(row.orderId, row.lineId);
    if (
      !uuid.test(row.orderId) ||
      !uuid.test(row.lineId) ||
      !Number.isInteger(row.revision) ||
      row.revision < 1 ||
      keys.has(key) ||
      !Number.isFinite(row.quantity) ||
      row.quantity <= 0 ||
      row.quantity > 1000000 ||
      Math.abs(row.quantity * 1000 - Math.round(row.quantity * 1000)) > 1e-6 ||
      (row.instructions !== undefined &&
        (typeof row.instructions !== "string" ||
          row.instructions.length > 10000)) ||
      (row.description !== undefined &&
        (typeof row.description !== "string" ||
          !row.description.trim() ||
          row.description.length > 500)) ||
      (row.executionAttachments !== undefined &&
        !validPlanExecutionAttachments(row.executionAttachments))
    )
      throw Error("Review original Sales Order lines and quantities.");
    keys.add(key);
    if (orders) {
      const order = orders.find(
          (order) => order.id === row.orderId && order.sourceKind === "order",
        ),
        line = order?.lines.find((line) => line.id === row.lineId);
      if (
        !line ||
        order?.revision !== row.revision ||
        row.quantity > line.quantity
      )
        throw Error("Sales demand changed. Reload before planning.");
      if (
        !["m", "kg", "g", "l"].includes(quantityUnit(line.unit)) &&
        !Number.isInteger(row.quantity)
      )
        throw Error("Pieces require whole quantities.");
      const current = demandCompatibility(line);
      if (compatibility !== undefined && current !== compatibility)
        throw Error(
          "Choose compatible reference items and units for one batch.",
        );
      compatibility = current;
    }
  }
  return request;
}
