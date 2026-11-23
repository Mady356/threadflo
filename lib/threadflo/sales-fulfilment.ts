import type { SalesOrderLine } from "./sales-order";

export type FulfilmentPiece = {
  id: string;
  product_id: string;
  quantity: number;
  colour: string;
  size?: string;
  allocated_line: string | null;
};
const normal = (value: string | undefined) =>
  (value || "").trim().toLowerCase();
export function matchesOrderPiece(
  line: SalesOrderLine,
  piece: FulfilmentPiece,
) {
  if (line.quantity <= line.invoiced + line.cancelled) return false;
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
