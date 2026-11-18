/** Sales Orders are demand. No inventory, reservation or invoice is created here. */
export type SalesOrderLine = {
  id: string;
  kind: "ready" | "custom";
  productId?: string;
  name: string;
  code: string;
  colour: string;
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
  id: string;
  entity: string;
  reference: string;
  revision: number;
  status: "open" | "cancelled" | "completed";
  customer: { id: string; name: string; phone: string };
  neededBy: string;
  lines: SalesOrderLine[];
};
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function validateSalesOrder(order: SalesOrder) {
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
    !uuid.test(line.id) ||
    !["ready", "custom"].includes(line.kind) ||
    typeof line.name !== "string" ||
    !line.name.trim() ||
    line.name.length > 500 ||
    typeof line.code !== "string" ||
    line.code.length > 100 ||
    typeof line.colour !== "string" ||
    line.colour.length > 100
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
    !["m", "mtr", "metre", "meter", "kg", "g", "l", "litre"].includes(
      line.unit.toLowerCase(),
    ) &&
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
export function orderQuantities(order: SalesOrder) {
  return order.lines.reduce(
    (totals, line) => ({
      ordered: totals.ordered + line.quantity,
      invoiced: totals.invoiced + line.invoiced,
      remaining:
        totals.remaining +
        Math.max(0, line.quantity - line.invoiced - line.cancelled),
    }),
    { ordered: 0, invoiced: 0, remaining: 0 },
  );
}
