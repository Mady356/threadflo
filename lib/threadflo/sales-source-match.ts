import type { SalesOrder } from "./sales-order";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export type ReceivedSourceItem = {
  id: string;
  product_id: string;
  location_id: string;
  barcode: string | null;
  quantity: number;
  colour: string;
  revision: number;
  name: string;
  code: string;
};
export function readReceivedSourcePage(
  value: unknown,
  after?: string,
  unavailable = false,
) {
  const body = value as {
    version?: unknown;
    pieces?: ReceivedSourceItem[];
    hasMore?: unknown;
    nextCursor?: unknown;
  };
  if (
    !body ||
    body.version !== 1 ||
    !Array.isArray(body.pieces) ||
    body.pieces.length > (unavailable ? 20 : 100) ||
    typeof body.hasMore !== "boolean" ||
    new Set(body.pieces.map((piece) => piece?.id)).size !==
      body.pieces.length ||
    body.pieces.some(
      (piece) =>
        !piece ||
        ![piece.id, piece.product_id, piece.location_id].every(
          (id) => typeof id === "string" && uuid.test(id),
        ) ||
        !Number.isFinite(piece.quantity) ||
        (unavailable ? piece.quantity !== 0 : piece.quantity <= 0) ||
        !Number.isInteger(piece.revision) ||
        piece.revision < 0 ||
        typeof piece.colour !== "string" ||
        piece.colour.length > 100 ||
        typeof piece.name !== "string" ||
        piece.name.length > 500 ||
        typeof piece.code !== "string" ||
        piece.code.length > 200 ||
        (piece.barcode !== null &&
          (typeof piece.barcode !== "string" || piece.barcode.length > 200)) ||
        (after !== undefined && piece.id <= after),
    ) ||
    (body.hasMore &&
      (typeof body.nextCursor !== "string" ||
        !uuid.test(body.nextCursor) ||
        !body.pieces.length ||
        body.nextCursor !== body.pieces.at(-1)!.id)) ||
    (!body.hasMore && body.nextCursor !== null && body.nextCursor !== undefined)
  )
    throw Error(
      "Received-item search could not be verified. Retry the original search.",
    );
  return {
    pieces: body.pieces,
    next: body.hasMore ? String(body.nextCursor) : null,
  };
}
export type SalesSourceMatch = {
  id: string;
  lineId: string;
  stockId: string;
  purchaseId: string;
  purchaseLineId: string;
  source: {
    id: string;
    name: string;
    code: string;
    instructions: string;
    quantity: number;
    unit: string;
  };
};
export function validSourceMatches(
  value: unknown,
  order: SalesOrder,
): value is SalesSourceMatch[] {
  if (!Array.isArray(value) || value.length > 200) return false;
  const seen = new Set<string>();
  return value.every((match: SalesSourceMatch) => {
    if (
      !match ||
      ![
        match.id,
        match.lineId,
        match.stockId,
        match.purchaseId,
        match.purchaseLineId,
      ].every((id) => typeof id === "string" && uuid.test(id)) ||
      seen.has(match.id) ||
      !order.lines.some(
        (line) =>
          line.id === match.lineId &&
          line.kind === "custom" &&
          line.fulfilment === "Source",
      ) ||
      !match.source ||
      match.source.id !== match.lineId ||
      typeof match.source.name !== "string" ||
      match.source.name.length > 500 ||
      typeof match.source.code !== "string" ||
      match.source.code.length > 100 ||
      typeof match.source.instructions !== "string" ||
      match.source.instructions.length > 10000 ||
      typeof match.source.unit !== "string" ||
      !match.source.unit.trim() ||
      match.source.unit.length > 40 ||
      !Number.isFinite(match.source.quantity) ||
      match.source.quantity <= 0
    )
      return false;
    seen.add(match.id);
    return true;
  });
}
