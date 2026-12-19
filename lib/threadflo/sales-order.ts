import {
  validOrderAttachment,
  type OrderAttachment,
} from "./sales-order-attachments";
import { quantityUnit } from "./quantity-unit";
/** Sales Orders are demand. No inventory, reservation or invoice is created here. */
export type SalesOrderLine = {
  id: string;
  kind: "ready" | "custom";
  productId?: string;
  name: string;
  code: string;
  colour: string;
  size?: string;
  referenceAssets?: string[];
  attachments?: OrderAttachment[];
  quantity: number;
  unit: string;
  estimatedRate: number;
  fulfilment: "Ready" | "Make" | "Source" | "Later";
  instructions: string;
  instructionVersion: number;
  invoiced: number;
  cancelled: number;
};
export type SalesOrder = {
  initialAdvance?: {
    amount: number;
    method: "Cash" | "UPI" | "Bank transfer" | "Card";
    reference: string;
    date: string;
    received: true;
  };
  productionImpactReview?: { revision: number; allocationIds: string[] };
  id: string;
  entity: string;
  reference: string;
  revision: number;
  status: "open" | "cancelled" | "completed";
  customer: { id: string; name: string; phone: string };
  neededBy: string;
  lines: SalesOrderLine[];
};
export type OrderProductionImpact = {
  allocationId: string;
  productionOrderId: string;
  productionItemId?: string;
  productionReference?: string;
  lineId: string;
  original: Partial<SalesOrderLine>;
  requested: Partial<SalesOrderLine>;
  issues?: { id: string; reference: string; version: number; status: string }[];
};
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function validateSalesOrder(order: SalesOrder) {
  if (order?.initialAdvance) {
    const a = order.initialAdvance;
    if (
      order.revision !== 0 ||
      !Number.isFinite(a.amount) ||
      a.amount <= 0 ||
      a.amount > 9999999999.99 ||
      Math.abs(a.amount * 100 - Math.round(a.amount * 100)) > 1e-6 ||
      !["Cash", "UPI", "Bank transfer", "Card"].includes(a.method) ||
      typeof a.reference !== "string" ||
      a.reference.length > 200 ||
      !/^\d{4}-\d{2}-\d{2}$/.test(a.date) ||
      !Number.isFinite(Date.parse(a.date)) ||
      new Date(a.date).toISOString().slice(0, 10) !== a.date ||
      a.received !== true
    )
      throw Error(
        "Verify the actual initial advance, method, reference and date.",
      );
  }
  if (
    !order ||
    !uuid.test(order.id) ||
    !uuid.test(order.entity) ||
    !Number.isInteger(order.revision) ||
    order.revision < 0 ||
    !order.customer ||
    !uuid.test(order.customer.id)
  )
    throw Error("Choose a customer and an authorised store.");
  if (
    order.neededBy &&
    (!/^\d{4}-\d{2}-\d{2}$/.test(order.neededBy) ||
      !Number.isFinite(Date.parse(order.neededBy)) ||
      new Date(order.neededBy).toISOString().slice(0, 10) !== order.neededBy)
  )
    throw Error("Choose a valid needed-by date.");
  if (
    !Array.isArray(order.lines) ||
    !order.lines.length ||
    order.lines.length > 100 ||
    new Set(order.lines.map((l) => l.id)).size !== order.lines.length
  )
    throw Error("Add between one and 100 distinct order lines.");
  for (const line of order.lines) validateSalesOrderLine(line);
}
export function validateSalesOrderLine(line: SalesOrderLine) {
  if (
    line.attachments !== undefined &&
    (!Array.isArray(line.attachments) ||
      line.attachments.length > 16 ||
      new Set(line.attachments.map((a) => a.id)).size !==
        line.attachments.length ||
      line.attachments.some((a) => !validOrderAttachment(a)))
  )
    throw Error("Choose up to sixteen saved instruction attachments.");
  if (
    line.referenceAssets !== undefined &&
    (!Array.isArray(line.referenceAssets) ||
      line.referenceAssets.length > 8 ||
      new Set(line.referenceAssets).size !== line.referenceAssets.length ||
      line.referenceAssets.some((id) => !uuid.test(id)))
  )
    throw Error("Choose up to eight saved reference photos.");
  if (
    !uuid.test(line.id) ||
    !["ready", "custom"].includes(line.kind) ||
    typeof line.name !== "string" ||
    !line.name.trim() ||
    line.name.length > 500 ||
    typeof line.code !== "string" ||
    line.code.length > 100 ||
    typeof line.colour !== "string" ||
    line.colour.length > 100 ||
    (line.size !== undefined &&
      (typeof line.size !== "string" || line.size.length > 100))
  )
    throw Error("Review the requested item.");
  if (
    typeof line.unit !== "string" ||
    !line.unit.trim() ||
    line.unit.length > 20 ||
    !Number.isFinite(line.quantity) ||
    line.quantity <= 0 ||
    line.quantity > 1000000 ||
    Math.abs(line.quantity * 1000 - Math.round(line.quantity * 1000)) > 1e-6
  )
    throw Error("Review order quantities and units.");
  if (
    !["m", "kg", "g", "l"].includes(quantityUnit(line.unit)) &&
    !Number.isInteger(line.quantity)
  )
    throw Error("Pieces require whole quantities.");
  if (
    !Number.isFinite(line.estimatedRate) ||
    line.estimatedRate < 0 ||
    line.estimatedRate > 100000000 ||
    Math.abs(line.estimatedRate * 100 - Math.round(line.estimatedRate * 100)) >
      1e-6
  )
    throw Error("Enter a valid estimated rate.");
  if (typeof line.instructions !== "string" || line.instructions.length > 10000)
    throw Error("Instructions are too long.");
  if (
    line.kind === "ready" &&
    (!uuid.test(line.productId || "") || line.fulfilment !== "Ready")
  )
    throw Error("Choose a catalogue item for ready-made demand.");
  if (
    line.kind === "custom" &&
    (!["Make", "Source", "Later"].includes(line.fulfilment) ||
      (line.productId && !uuid.test(line.productId)))
  )
    throw Error("Choose Make, Source or Later for custom work.");
}
export function remainingSalesOrderLineQuantity(line: Pick<SalesOrderLine, "quantity" | "invoiced" | "cancelled">) {
  return Math.max(0, line.quantity - line.invoiced - line.cancelled);
}

export function orderQuantities(order: SalesOrder) {
  return order.lines.reduce(
    (totals, line) => ({
      ordered: totals.ordered + line.quantity,
      invoiced: totals.invoiced + line.invoiced,
      remaining:
        totals.remaining +
        remainingSalesOrderLineQuantity(line),
    }),
    { ordered: 0, invoiced: 0, remaining: 0 },
  );
}

export function isMixedCustomOrder(order: SalesOrder, line: SalesOrderLine) {
  return (
    line.kind === "custom" &&
    (line.fulfilment === "Source" || line.fulfilment === "Make") &&
    line.quantity === 1 &&
    ["pc", "pcs"].includes(line.unit) &&
    order.lines.length > 1 &&
    order.lines.every(
      (row) =>
        row.id === line.id ||
        (row.kind === "ready" && ["pc", "pcs"].includes(row.unit)),
    )
  );
}

export function readyOrderGroupLabel(
  lines: SalesOrderLine[],
  abbreviated = false,
) {
  const designs = new Set(lines.map((line) => line.productId)).size;
  const pieces = lines.reduce((sum, line) => sum + line.quantity, 0);
  const unit = abbreviated
    ? pieces === 1
      ? "pc"
      : "pcs"
    : pieces === 1
      ? "piece"
      : "pieces";
  return `${designs} ${designs === 1 ? "design" : "designs"} · ${pieces} ${unit}`;
}
