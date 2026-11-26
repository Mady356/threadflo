import type { SalesOrder } from "./sales-order";
export type ServiceWorkRow = {
  id: string;
  orderId: string;
  reference: string;
  customer: string;
  garment: string;
  stage: "received" | "with_karigar" | "ready";
};
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Join only the already-authorised bounded order page to actual custody.
 * No customer-owned garment is inferred from a custom/Make product label. */
export function serviceWorkRows(
  orders: SalesOrder[],
  custody: Record<string, unknown>[],
  entity: string,
): ServiceWorkRow[] {
  if (
    !Array.isArray(orders) ||
    orders.length > 40 ||
    !Array.isArray(custody) ||
    custody.length > 40
  )
    throw Error("Customer alterations unavailable.");
  return orders.flatMap((order) => {
    const matches = custody.filter((c) => c.order_id === order.id);
    if (!matches.length) return [];
    if (matches.length !== 1)
      throw Error("Customer garment source is ambiguous.");
    const c = matches[0];
    if (
      !uuid.test(String(c.id)) ||
      c.company_entity_id !== entity ||
      c.customer_id !== order.customer.id ||
      typeof c.garment !== "string" ||
      !c.garment.trim() ||
      !["received", "with_karigar", "ready", "handed_over"].includes(
        String(c.stage),
      )
    )
      throw Error("Customer garment source does not match this store.");
    if (c.stage === "handed_over") return [];
    return [
      {
        id: c.id as string,
        orderId: order.id,
        reference: order.reference,
        customer: order.customer.name,
        garment: c.garment,
        stage: c.stage as ServiceWorkRow["stage"],
      },
    ];
  });
}
export function readServiceWorkPage(
  value: unknown,
  entity: string,
  offset = 0,
): { rows: ServiceWorkRow[]; next: number | null } {
  const v = value as {
    version?: unknown;
    entity?: unknown;
    items?: unknown;
    next?: unknown;
  };
  if (
    !v ||
    v.version !== 1 ||
    v.entity !== entity ||
    !Array.isArray(v.items) ||
    v.items.length > 40 ||
    !(v.next === null || (Number.isSafeInteger(v.next) && Number(v.next) > offset))
  )
    throw Error("Customer alterations unavailable in this store.");
  const rows = v.items as ServiceWorkRow[];
  if (
    rows.some(
      (r) =>
        !r ||
        !uuid.test(r.id) ||
        !uuid.test(r.orderId) ||
        ![r.reference, r.customer, r.garment].every(
          (s) => typeof s === "string" && s.trim(),
        ) ||
        !["received", "with_karigar", "ready"].includes(r.stage),
    ) ||
    new Set(rows.map((r) => r.id)).size !== rows.length ||
    new Set(rows.map((r) => r.orderId)).size !== rows.length
  )
    throw Error("Saved customer garment details could not be verified.");
  return { rows, next: v.next as number | null };
}
export const serviceStageLabel = {
  received: "Received from customer",
  with_karigar: "With karigar",
  ready: "Work ready",
} as const;
