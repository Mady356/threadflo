import type { SalesOrder, SalesOrderLine } from "./sales-order";
import { sameQuantityUnit } from "./quantity-unit";

export type SalesOrderFulfilmentState = {
  version: number;
  sourceProjectionVersion?: number;
  piecePagingVersion?: number;
  reservationBalanceVersion?: number;
  reservationReviewRequired?: boolean;
  handoverCount?: number;
  sourceMatches?: import("./sales-source-match").SalesSourceMatch[];
  order: SalesOrder;
  preference: "together" | "partial";
  revision: number;
  pieces: (FulfilmentPiece & {
    location_id: string;
    barcode: string | null;
    revision: number;
    name: string;
    code: string;
    unit?: string | null;
    retailPreset?: number | null;
    serialized?: boolean;
  })[];
  hasMore: boolean;
  reservations: { stock_id: string; line_id: string; quantity: number }[];
  invoices: {
    visitId: string;
    lineId: string;
    quantity: number;
    reference: string;
    invoiceLineId?: string;
    handed?: number;
    returned?: number;
  }[];
  advances: {
    id: string;
    amount: number;
    remaining: number;
    method: string;
    reference: string;
    date: string;
  }[];
  advanceUsage: {
    id: string;
    advanceId: string;
    visitId: string;
    amount: number;
    reference: string;
    date: string;
  }[];
  overview?: {
    plans: {
      lineId: string;
      quantity: number;
      productionOrderId?: string;
      reference?: string;
      issued?: boolean;
    }[];
    workState?: { unplanned?: number };
  };
};

export type FulfilmentPiece = {
  id: string;
  product_id: string;
  quantity: number;
  colour: string;
  size?: string;
  allocated_line: string | null;
  unit?: string | null;
};
const normal = (value: string | undefined) =>
  (value || "").trim().toLowerCase();
export function matchesOrderPiece(
  line: SalesOrderLine,
  piece: FulfilmentPiece,
) {
  if (line.quantity <= line.invoiced + line.cancelled) return false;
  if (piece.unit && !sameQuantityUnit(line.unit, piece.unit)) return false;
  if (piece.allocated_line) return piece.allocated_line === line.id;
  return (
    line.kind === "ready" &&
    line.productId === piece.product_id &&
    (!normal(line.colour) || normal(line.colour) === normal(piece.colour)) &&
    (!normal(line.size) || normal(line.size) === normal(piece.size))
  );
}
/** Count each exact piece once. Specific variant demands consume their pool
 * before unconstrained lines, so one physical item never appears twice. */
export function readyOrderQuantities(
  lines: SalesOrderLine[],
  pieces: FulfilmentPiece[],
) {
  const remaining = new Map(pieces.map((p) => [p.id, Number(p.quantity)]));
  const counts: Record<string, number> = {};
  const ordered = [...lines].sort(
    (a, b) =>
      Number(Boolean(b.colour)) +
      Number(Boolean(b.size)) -
      Number(Boolean(a.colour)) -
      Number(Boolean(a.size)),
  );
  for (const line of ordered) {
    let needed = Math.max(0, line.quantity - line.invoiced - line.cancelled),
      count = 0;
    for (const piece of pieces) {
      const available = remaining.get(piece.id) || 0;
      if (!needed || !available || !matchesOrderPiece(line, piece)) continue;
      const used = Math.min(needed, available);
      remaining.set(piece.id, available - used);
      needed -= used;
      count += used;
    }
    counts[line.id] = count;
  }
  return counts;
}
