import type { SalesOrderFulfilmentState } from "./sales-fulfilment";
export type OrderPiece = SalesOrderFulfilmentState["pieces"][number] & {
  status: "in_stock" | "reserved";
  serialized: boolean;
  size: string;
  unit: string | null;
  retailPreset: number | null;
};
export type OrderPieceFilters = {
  line?: string;
  location?: string;
  product?: string;
  barcode?: string;
  after?: string;
  snapshot?: string;
  orderRevision?: number;
  fulfilmentRevision?: number;
};
export type OrderPiecePage = {
  version: 1;
  pieceProjectionVersion: 1;
  orderId: string;
  entity: string;
  orderRevision: number;
  fulfilmentRevision: number;
  orderStatus: "open" | "completed" | "cancelled";
  reservationReviewRequired: boolean;
  lineId: string | null;
  location: string | null;
  productId: string | null;
  barcode: string | null;
  snapshot: string;
  hasMore: boolean;
  next: string | null;
  pieces: OrderPiece[];
};
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const validRevision = (value: unknown): value is number =>
  Number.isSafeInteger(value) && Number(value) >= 0;
const nonnegative = (n: unknown): n is number =>
  typeof n === "number" && Number.isFinite(n) && n >= 0;
const failure =
  "Original order stock could not be verified. Reload its saved allocation before selecting another piece.";
export function readOrderPiecePage(
  value: unknown,
  order: string,
  entity: string,
  filters: OrderPieceFilters = {},
): OrderPiecePage {
  try {
    const p = value as OrderPiecePage;
    if (
      !uuid.test(order) ||
      !uuid.test(entity) ||
      p.version !== 1 ||
      p.pieceProjectionVersion !== 1 ||
      p.orderId !== order ||
      p.entity !== entity ||
      !validRevision(p.orderRevision) ||
      !validRevision(p.fulfilmentRevision) ||
      !["open", "completed", "cancelled"].includes(p.orderStatus) ||
      typeof p.reservationReviewRequired !== "boolean" ||
      typeof p.hasMore !== "boolean" ||
      p.lineId !== (filters.line || null) ||
      p.location !== (filters.location || null) ||
      p.productId !== (filters.product || null) ||
      p.barcode !== (filters.barcode ?? null) ||
      (filters.orderRevision !== undefined &&
        p.orderRevision !== filters.orderRevision) ||
      (filters.fulfilmentRevision !== undefined &&
        p.fulfilmentRevision !== filters.fulfilmentRevision) ||
      !/^[a-f0-9]{32}$/.test(p.snapshot) ||
      (filters.snapshot !== undefined && p.snapshot !== filters.snapshot) ||
      !Array.isArray(p.pieces) ||
      p.pieces.length > 100 ||
      (p.hasMore
        ? p.pieces.length !== 100 || p.next !== p.pieces.at(-1)?.id
        : p.next !== null)
    )
      throw Error();
    let previous = filters.after?.toLowerCase() || "";
    for (const row of p.pieces) {
      if (
        !row ||
        !uuid.test(row.id) ||
        row.id.toLowerCase() <= previous ||
        !uuid.test(row.product_id) ||
        !uuid.test(row.location_id) ||
        !nonnegative(row.quantity) ||
        !row.quantity ||
        Math.abs(row.quantity * 1000 - Math.round(row.quantity * 1000)) >
          1e-6 ||
        !validRevision(row.revision) ||
        !["in_stock", "reserved"].includes(row.status) ||
        (row.barcode !== null &&
          (typeof row.barcode !== "string" || row.barcode.length > 200)) ||
        typeof row.name !== "string" ||
        typeof row.code !== "string" ||
        typeof row.colour !== "string" ||
        typeof row.size !== "string" ||
        (row.unit !== null && typeof row.unit !== "string") ||
        typeof row.serialized !== "boolean" ||
        (row.allocated_line !== null && !uuid.test(row.allocated_line)) ||
        (row.retailPreset !== null && !nonnegative(row.retailPreset)) ||
        (filters.location && row.location_id !== filters.location) ||
        (filters.product && row.product_id !== filters.product) ||
        (filters.barcode !== undefined && row.barcode !== filters.barcode)
      )
        throw Error();
      previous = row.id.toLowerCase();
    }
    return p;
  } catch {
    throw Error(failure);
  }
}
export function appendOrderPiecePage(
  current: OrderPiecePage,
  next: OrderPiecePage,
): OrderPiecePage {
  if (
    current.next === null ||
    current.snapshot !== next.snapshot ||
    current.orderId !== next.orderId ||
    current.entity !== next.entity ||
    current.orderRevision !== next.orderRevision ||
    current.fulfilmentRevision !== next.fulfilmentRevision ||
    current.lineId !== next.lineId ||
    current.location !== next.location ||
    current.productId !== next.productId ||
    current.barcode !== next.barcode ||
    next.pieces.some(
      (p) => p.id.toLowerCase() <= current.next!.toLowerCase(),
    ) ||
    new Set([...current.pieces, ...next.pieces].map((p) => p.id)).size !==
      current.pieces.length + next.pieces.length
  )
    throw Error(
      "Original order stock changed between pages. Reload before selecting or confirming stock.",
    );
  return { ...next, pieces: [...current.pieces, ...next.pieces] };
}
export async function loadOrderPiecePage(
  entity: string,
  order: string,
  filters: OrderPieceFilters = {},
  options: { signal?: AbortSignal; fetcher?: typeof fetch } = {},
) {
  const query = new URLSearchParams({ entity, order, pieces: "1" });
  for (const [key, value] of Object.entries(filters))
    if (value !== undefined) query.set(key, String(value));
  const response = await (options.fetcher || fetch)(
      `/api/sales/fulfilment?${query}`,
      { cache: "no-store", signal: options.signal },
    ),
    body = await response.json();
  if (!response.ok) throw Error(body.error || failure);
  return readOrderPiecePage(body, order, entity, filters);
}
