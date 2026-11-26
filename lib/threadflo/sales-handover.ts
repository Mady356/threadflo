import type { SalesOrderFulfilmentState } from "./sales-fulfilment";
import type { FulfilmentLine, VisitRecord } from "./sales-visit";

export type HandoverConfirmation = {
  version: 1;
  method: string;
  recipient: string;
  orderId?: string;
};
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function validHandoverConfirmation(
  value: unknown,
): value is HandoverConfirmation {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const h = value as HandoverConfirmation;
  return (
    h.version === 1 &&
    typeof h.method === "string" &&
    h.method.trim().length > 0 &&
    h.method.length <= 100 &&
    typeof h.recipient === "string" &&
    h.recipient.trim().length > 0 &&
    h.recipient.length <= 200 &&
    (h.orderId === undefined ||
      (typeof h.orderId === "string" && uuid.test(h.orderId)))
  );
}

export type HandoverGroup = {
  key: string;
  name: string;
  unit: string;
  quantity: number;
  amount: number;
  barcodes: string[];
  lines: { id: string; quantity: number }[];
  ready: boolean;
};
/** Only original lines allocated to this SO may appear. Grouping is visual;
 * submission retains every original invoice-line identity and quantity. */
export function orderHandoverGroups(
  state: SalesOrderFulfilmentState,
  record: VisitRecord,
): HandoverGroup[] {
  if (
    state.sourceProjectionVersion !== 1 ||
    record.status !== "confirmed" ||
    record.document.document.h.company_entity_id !== state.order.entity
  )
    throw Error(
      "The original order and invoice handover sources could not be verified.",
    );
  const allocations = state.invoices.filter((i) => i.visitId === record.id);
  if (
    !allocations.length ||
    allocations.some((i) => !i.invoiceLineId) ||
    new Set(allocations.map((i) => i.invoiceLineId)).size !== allocations.length
  )
    throw Error("This invoice has no verified original items for this order.");
  const groups = new Map<string, HandoverGroup>();
  for (const allocation of allocations) {
    const line = (record.lines || []).find(
        (l) => l.id === allocation.invoiceLineId,
      ),
      demand = state.order.lines.find((l) => l.id === allocation.lineId);
    if (
      !line ||
      !demand ||
      !validOriginalLine(line) ||
      line.quantity !== allocation.quantity ||
      line.handed !== allocation.handed ||
      line.returned !== allocation.returned
    )
      throw Error(
        "The invoice handover quantities changed. Reload the original records before confirming.",
      );
    const quantity = Number((line.quantity - line.handed).toFixed(3));
    if (!quantity) continue;
    const s = line.snapshot,
      key = JSON.stringify([
        allocation.lineId,
        s.pid,
        s.name,
        s.code,
        s.pieceColour,
        s.size,
        s.rate,
        demand.unit,
        line.readiness,
      ]);
    const group = groups.get(key) || {
      key,
      name: String(s.name),
      unit: demand.unit,
      quantity: 0,
      amount: 0,
      barcodes: [],
      lines: [],
      ready: line.readiness === "Ready",
    };
    group.quantity = Number((group.quantity + quantity).toFixed(3));
    group.amount = Number(
      (group.amount + (line.total * quantity) / line.quantity).toFixed(2),
    );
    if (typeof s.stockBarcode === "string" && s.stockBarcode)
      group.barcodes.push(s.stockBarcode);
    group.lines.push({ id: line.id, quantity });
    groups.set(key, group);
  }
  return [...groups.values()];
}
function validOriginalLine(line: FulfilmentLine) {
  return (
    line.snapshot &&
    typeof line.snapshot.name === "string" &&
    line.snapshot.name.trim() &&
    [line.quantity, line.handed, line.returned, line.total].every(
      (n) => typeof n === "number" && Number.isFinite(n) && n >= 0,
    ) &&
    line.quantity > 0 &&
    line.handed <= line.quantity &&
    line.returned <= line.handed
  );
}
