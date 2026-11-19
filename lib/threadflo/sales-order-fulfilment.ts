import type { SalesOrder, SalesOrderLine } from "./sales-order";
import type { VoucherLine } from "./voucher-config";

export type OrderItemMatch = {
  id: string;
  lineId: string;
  productId: string;
  stockId: string;
  locationId: string;
  location: string;
  quantity: number;
  invoiced: number;
  available: number;
  snapshot: {
    reference: SalesOrderLine;
    actual: {
      productId: string;
      name: string;
      code: string;
      stockId: string;
      barcode: string | null;
      locationId: string;
      pieceColour?: string;
      metadata: Record<string, unknown>;
    };
  };
};
export type OrderFulfilment = {
  version: 1;
  matches: OrderItemMatch[];
  invoices: {
    id: string;
    reference: string;
    total: number;
    paid: number;
    createdAt: string;
    items: {
      id: string;
      lineId: string;
      quantity: number;
      unit: string;
      name: string;
      code: string;
      kind: SalesOrderLine["kind"];
    }[];
  }[];
};
export type OrderInvoiceSelection = { matchId: string; quantity: number };
export function orderUnitFamily(unit: string) {
  const normal = unit.toLowerCase();
  return ["pcs", "pc", "piece", "pieces"].includes(normal)
    ? "pcs"
    : ["m", "mtr", "metre", "meter"].includes(normal)
      ? "m"
      : normal;
}

/** Never add fabric lengths, pieces and weights into a misleading piece count. */
export function orderQuantityLabel(
  quantities: { quantity: number; unit: string }[],
  omitPieces = false,
) {
  const groups = new Map<string, number>();
  for (const { quantity, unit } of quantities) {
    const family = orderUnitFamily(unit);
    groups.set(family, (groups.get(family) || 0) + quantity);
  }
  const nonzero = [...groups].filter(([, quantity]) => quantity > 0);
  if (!nonzero.length) return omitPieces ? "0" : "0 pieces";
  return nonzero
    .map(([unit, quantity]) => {
      const amount = String(Math.round(quantity * 1000) / 1000);
      return unit === "pcs"
        ? omitPieces && groups.size === 1
          ? amount
          : `${amount} pieces`
        : `${amount} ${unit}`;
    })
    .join(" + ");
}

/** Reject corrupted/cross-order retained requests before an automatic retry. */
export function retainedOrderRequestMatches(
  value: unknown,
  entity: string,
  order: string,
): boolean {
  const request = value as { path?: string; body?: Record<string, any> } | null;
  if (!request?.body) return false;
  const body = request.body,
    uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (request.path === "/api/sales/orders/matches")
    return (
      body.entity === entity &&
      body.order === order &&
      uuid.test(body.operation) &&
      Number.isInteger(body.revision) &&
      body.revision > 0 &&
      ["match", "remove"].includes(body.request?.action)
    );
  if (request.path === "/api/sales/visits")
    return (
      body.action === "save" &&
      uuid.test(body.id) &&
      uuid.test(body.eventId) &&
      body.revision === 0 &&
      body.document?.id === body.id &&
      body.document?.document?.id === body.id &&
      body.document?.document?.h?.company_entity_id === entity &&
      body.document?.document?.h?.sourceOrderId === order
    );
  return false;
}

/** Pure preview. Authoritative availability/remaining quantity are rechecked in SQL. */
export function orderInvoiceLines(
  order: SalesOrder,
  state: OrderFulfilment,
  selected: OrderInvoiceSelection[],
  lines: Map<string, VoucherLine>,
) {
  if (order.status !== "open" || !selected.length)
    throw Error("Select available order items.");
  if (new Set(selected.map((s) => s.matchId)).size !== selected.length)
    throw Error("An actual item is selected twice.");
  const totals = new Map<string, number>(),
    stockTotals = new Map<string, number>();
  let location = "";
  return selected.map((selection) => {
    const match = state.matches.find((m) => m.id === selection.matchId);
    const reference = order.lines.find((l) => l.id === match?.lineId);
    const actual = match ? lines.get(match.id) : undefined;
    const qty = selection.quantity;
    if (
      !match ||
      !reference ||
      !actual ||
      actual.pid !== match.productId ||
      actual.stockId !== match.stockId
    )
      throw Error("Reload the actual item before checkout.");
    if (
      !Number.isFinite(qty) ||
      qty <= 0 ||
      Math.abs(Math.round(qty * 1000) - qty * 1000) > 1e-6 ||
      qty > match.available
    )
      throw Error("Review available invoice quantities.");
    if (
      !["m", "mtr", "metre", "meter", "kg", "g", "l", "litre"].includes(
        reference.unit.toLowerCase(),
      ) &&
      !Number.isInteger(qty)
    )
      throw Error("Pieces require whole quantities.");
    if (location && location !== match.locationId)
      throw Error("Select one selling location per invoice.");
    location = match.locationId;
    const total = (totals.get(reference.id) || 0) + qty;
    if (total > reference.quantity - reference.invoiced - reference.cancelled)
      throw Error("Quantity exceeds the remaining order demand.");
    totals.set(reference.id, total);
    if (
      orderUnitFamily(String(actual.unit || "pcs")) !==
      orderUnitFamily(reference.unit)
    )
      throw Error("The actual item uses a different unit.");
    const stockTotal = (stockTotals.get(match.stockId) || 0) + qty;
    if (
      Number.isFinite(actual.stockQuantity) &&
      stockTotal > Number(actual.stockQuantity)
    )
      throw Error("The same piece or lot is selected beyond its availability.");
    stockTotals.set(match.stockId, stockTotal);
    // A quoted order rate is only a proposal; normal checkout permissions/tax
    // validation still run against the actual product and exact stock identity.
    return {
      ...actual,
      qty,
      rate: reference.estimatedRate,
      unit: actual.unit,
      sourceOrderLineId: reference.id,
      orderMatchId: match.id,
      sourceOrderReferenceCode: reference.code,
    };
  });
}
