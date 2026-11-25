import type { SalesVisit } from "./sales-visit";
import type { SalesOrder } from "./sales-order";
import { number } from "./voucher-config";
/** Copies intent, never a reservation, payment, fulfilled quantity or invoice.
 * Fresh SO-line IDs prevent later cart edits from rewriting committed demand. */
export function salesOrderFromCart(
  visit: SalesVisit,
  entity: string,
): SalesOrder {
  if (
    visit.status !== "active" ||
    visit.document.h.company_entity_id !== entity
  )
    throw Error("Choose an active cart in this store.");
  return {
    id: crypto.randomUUID(),
    entity,
    reference: "",
    revision: 0,
    status: "open",
    customer: {
      id: String(visit.document.h.party || ""),
      name: String(visit.document.h.customer_name || ""),
      phone: String(visit.document.h.mobile || ""),
    },
    neededBy: "",
    lines: visit.document.lines.map((line) => ({
      id: crypto.randomUUID(),
      kind: line.pid ? "ready" : "custom",
      productId: line.pid || undefined,
      name: line.name,
      code: line.code || "",
      colour: String(line.pieceColour || ""),
      size: String(line.pieceSize || ''),
      quantity: number(line.qty),
      unit: String(line.unit || "pcs"),
      estimatedRate: number(line.rate),
      fulfilment: line.pid ? "Ready" : "Later",
      instructions: String(line.instructions || ""),
      instructionVersion: 1,
      invoiced: 0,
      cancelled: 0,
    })),
  };
}
