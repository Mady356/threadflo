import type { ProductionOrder } from "./orders";
const object = (value: unknown): value is Record<string, unknown> =>
  Boolean(value && typeof value === "object" && !Array.isArray(value));
/** Read observation only. A planned document is not evidence that work has
 * not started. Incomplete/malformed history never proves that absence. */
export function projectPlanWork(
  orders: ProductionOrder[],
  jobs: unknown[],
  complete: boolean,
): ProductionOrder[] {
  const issued = new Set<string>(),
    active = new Set<string>();
  let valid = complete;
  for (const row of jobs) {
    if (!object(row) || !object(row.workspace)) {
      valid = false;
      continue;
    }
    const workspace = row.workspace;
    if (["draft", "discarded"].includes(String(workspace.status))) continue;
    if (
      !["active", "completed"].includes(String(workspace.status)) ||
      !Array.isArray(workspace.orderGroups)
    ) {
      valid = false;
      continue;
    }
    for (const group of workspace.orderGroups) {
      if (!object(group) || typeof group.orderId !== "string") {
        valid = false;
        continue;
      }
      issued.add(group.orderId);
      if (workspace.status === "active") active.add(group.orderId);
    }
  }
  return orders.map((order) => ({
    ...order,
    workState: active.has(order.id)
      ? "active"
      : !valid
        ? "unavailable"
        : issued.has(order.id)
          ? "issued"
          : "planned",
  }));
}
export function planWorkLabel(order: ProductionOrder) {
  return order.status === "closed"
    ? "Closed"
    : order.workState === "active"
      ? "In progress"
      : order.workState === "issued"
        ? "Work issued"
        : order.workState === "planned"
          ? "Planned"
          : "Work status unavailable";
}
export function filterPlanOrders(
  orders: ProductionOrder[],
  query: string,
  recorded = false,
) {
  const literal = query.trim().toLowerCase();
  return orders.filter(
    (order) =>
      (recorded ? order.status === "closed" : order.status !== "closed") &&
      [
        order.reference,
        order.name,
        order.workType,
        order.sourceReference || "",
        ...(order.sourceAllocations?.map((row) => row.reference) || []),
        ...order.items.map((item) => item.description),
      ]
        .join(" ")
        .toLowerCase()
        .includes(literal),
  );
}
/** Verify the fields these operational list/detail views actually consume;
 * malformed reads are unavailable, never empty or fabricated plans. */
export function validProductionPlan(
  value: unknown,
  entity: string,
): value is ProductionOrder {
  if (
    !object(value) ||
    typeof value.id !== "string" ||
    value.entity !== entity ||
    !Number.isInteger(value.revision) ||
    Number(value.revision) < 1 ||
    !["planned", "closed"].includes(String(value.status)) ||
    !["reference", "name", "workType", "due"].every(
      (key) => typeof value[key] === "string",
    ) ||
    !Array.isArray(value.items) ||
    !value.items.length
  )
    return false;
  if (
    value.workState !== undefined &&
    !["planned", "active", "issued", "unavailable"].includes(
      String(value.workState),
    )
  )
    return false;
  if (
    value.preferredWorkerId !== undefined &&
    typeof value.preferredWorkerId !== "string"
  )
    return false;
  if (
    value.preferredWorker !== undefined &&
    (!object(value.preferredWorker) ||
      typeof value.preferredWorker.id !== "string" ||
      typeof value.preferredWorker.name !== "string")
  )
    return false;
  if (
    value.sourceAllocations !== undefined &&
    (!Array.isArray(value.sourceAllocations) ||
      !value.sourceAllocations.every(
        (row) =>
          object(row) &&
          typeof row.orderId === "string" &&
          typeof row.lineId === "string" &&
          typeof row.itemId === "string" &&
          typeof row.reference === "string" &&
          typeof row.quantity === "number" &&
          Number.isFinite(row.quantity) &&
          row.quantity > 0,
      ))
  )
    return false;
  return value.items.every(
    (item) =>
      object(item) &&
      typeof item.id === "string" &&
      typeof item.description === "string" &&
      typeof item.unit === "string" &&
      typeof item.quantity === "number" &&
      Number.isFinite(item.quantity) &&
      item.quantity > 0 &&
      object(item.instructions) &&
      typeof item.instructions.text === "string" &&
      Number.isInteger(item.instructions.version) &&
      Array.isArray(item.instructions.attachmentIds) &&
      item.instructions.attachmentIds.every((id) => typeof id === "string") &&
      (item.instructions.sourceSnapshot === undefined ||
        object(item.instructions.sourceSnapshot)),
  );
}
