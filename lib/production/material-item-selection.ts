import type { Job } from "./workspace";

/** Select only an actual saved PRD item. V2 may split one lot between distinct
 * items, but historical/one-item groups retain their original single-row path. */
export function nextMaterialItem(
  job: Job,
  groupId: string,
  stockId: string,
  workflowV2: boolean,
): { existingId: string } | { orderItemId?: string } {
  const group = job.orderGroups?.find((value) => value.id === groupId),
    sameLot = job.inputs.filter(
      (value) => value.stockId === stockId && value.orderGroupId === groupId,
    );
  if (workflowV2 && group && group.snapshot.items.length > 1) {
    const unused = group.snapshot.items.find(
      (item) => !sameLot.some((line) => line.orderItemId === item.id),
    );
    if (unused) return { orderItemId: unused.id };
  }
  if (sameLot.length) return { existingId: sameLot[0].id };
  return {};
}
