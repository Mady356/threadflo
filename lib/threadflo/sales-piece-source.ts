import type { VoucherLine } from "./voucher-config";
import type { RetailPiece } from "./retail-workflow";
import { loadOrderPiecePage } from "./sales-order-pieces";
/** Validate a saved exact identity, not its absence from a bounded first page.
 * Known barcodes are filtered on the server. Barcode-less SO lots are located
 * through snapshot-fenced pages without dropping the original selection. */
export async function loadSelectedSalePiece(
  line: VoucherLine,
  entity: string,
  location: string,
  options: { signal?: AbortSignal; fetcher?: typeof fetch } = {},
) {
  if (typeof line.stockId !== "string" || !line.stockId) return null;
  const barcode =
    typeof line.stockBarcode === "string" && line.stockBarcode
      ? line.stockBarcode
      : undefined;
  let page = await loadSalePieces(line, entity, location, {
    ...options,
    barcode,
  });
  for (;;) {
    const selected = page.pieces.find((p) => p.id === line.stockId);
    if (selected) return selected;
    if (
      !("next" in page) ||
      !page.next ||
      !("snapshot" in page) ||
      !page.snapshot ||
      !("fulfilmentRevision" in page)
    )
      return null;
    page = await loadSalePieces(line, entity, location, {
      ...options,
      barcode,
      after: page.next,
      snapshot: page.snapshot,
      fulfilmentRevision: page.fulfilmentRevision,
    });
  }
}
/** An SO's own explicit holds are not general free stock. Reuse the scoped
 * source projection rather than hiding those pieces in the retail picker. */
export async function loadSalePieces(
  line: Pick<VoucherLine, "pid"> &
    Partial<
      Pick<
        VoucherLine,
        | "sourceSalesOrderId"
        | "sourceSalesOrderLineId"
        | "sourceSalesOrderRevision"
      >
    >,
  entity: string,
  location: string,
  options: {
    signal?: AbortSignal;
    barcode?: string;
    after?: string;
    snapshot?: string;
    fulfilmentRevision?: number;
    fetcher?: typeof fetch;
  } = {},
) {
  const fetcher = options.fetcher || fetch;
  if (line.sourceSalesOrderId) {
    const order = String(line.sourceSalesOrderId);
    if (
      !line.sourceSalesOrderLineId ||
      !Number.isInteger(line.sourceSalesOrderRevision)
    )
      throw Error(
        "The original Sales Order allocation changed. Review its saved version before selecting stock.",
      );
    const source = await loadOrderPiecePage(
      entity,
      order,
      {
        line: String(line.sourceSalesOrderLineId),
        location,
        product: line.pid,
        orderRevision: Number(line.sourceSalesOrderRevision),
        barcode: options.barcode,
        after: options.after,
        snapshot: options.snapshot,
        fulfilmentRevision: options.fulfilmentRevision,
      },
      { fetcher, signal: options.signal },
    );
    if (source.orderStatus !== "open" || source.reservationReviewRequired)
      throw Error(
        "The original Sales Order allocation changed. Review its saved version before selecting stock.",
      );
    const pieces = source.pieces
      .filter((p) => p.unit?.trim())
      .map((p) => ({
        id: p.id,
        productId: p.product_id,
        barcode: p.barcode,
        quantity: p.quantity,
        colour: p.colour,
        size: p.size || "",
        unit: p.unit!,
        revision: p.revision,
        serialized: p.serialized === true,
        retailPreset: p.retailPreset ?? null,
      }));
    return {
      pieces,
      hasMore: source.hasMore,
      next: source.next,
      snapshot: source.snapshot,
      fulfilmentRevision: source.fulfilmentRevision,
    };
  }
  const q = new URLSearchParams({
      entity,
      location,
      product: line.pid,
      ...(options.barcode ? { barcode: options.barcode } : {}),
    }),
    r = await fetcher(`/api/sales/pieces?${q}`, {
      cache: "no-store",
      signal: options.signal,
    }),
    b = await r.json();
  if (!r.ok) throw Error(b.error || "Could not load pieces.");
  if (
    !Array.isArray(b.pieces) ||
    b.pieces.length > 100 ||
    b.pieces.some(
      (p: RetailPiece) =>
        !p ||
        !p.id ||
        !Number.isFinite(p.quantity) ||
        p.quantity <= 0 ||
        typeof p.unit !== "string",
    )
  )
    throw Error("Actual stock could not be verified. No selection changed.");
  return {
    pieces: b.pieces as (RetailPiece & { productId?: string })[],
    hasMore: Boolean(b.hasMore),
  };
}
