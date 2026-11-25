import {
  matchesOrderPiece,
  type SalesOrderFulfilmentState,
} from "./sales-fulfilment";
import type { FulfilmentSelection } from "./sales-fulfilment-selection";
import { loadOrderPiecePage } from "./sales-order-pieces";
export type FulfilmentConflictPiece = {
  id: string;
  lineId: string;
  quantity: number;
  barcode: string | null;
  revision: number;
  name: string;
  colour: string;
  size: string;
  unit: string;
  rate: number | null;
  location?: string;
};
/** A failure is not evidence of the failed piece's new owner or destination.
 * Compare only this actor's freshly scoped, actual eligible stock projection. */
export function remainingConflictSelection(
  state: SalesOrderFulfilmentState,
  original: FulfilmentConflictPiece[],
  expectedRevision: number,
  originalStockVerified = false,
): FulfilmentSelection {
  if (
    (state.hasMore && !originalStockVerified) ||
    state.reservationReviewRequired ||
    state.order.revision !== expectedRevision ||
    state.order.status !== "open"
  )
    return {};
  const result: FulfilmentSelection = {},
    quantities = new Map<string, number>();
  for (const old of original) {
    const stock = state.pieces.find((p) => p.id === old.id),
      line = state.order.lines.find((l) => l.id === old.lineId),
      already = quantities.get(old.lineId) || 0;
    if (
      !stock ||
      !line ||
      !matchesOrderPiece(line, stock) ||
      stock.barcode !== old.barcode ||
      stock.revision !== old.revision ||
      stock.quantity < old.quantity ||
      !Number.isFinite(old.quantity) ||
      old.quantity <= 0 ||
      old.quantity + already > line.quantity - line.cancelled - line.invoiced
    )
      continue;
    result[stock.id] = { lineId: line.id, quantity: old.quantity };
    quantities.set(line.id, already + old.quantity);
  }
  return result;
}

/** A bounded overview is not evidence that an older selected piece vanished.
 * Recheck each original identity against the exact scoped pool. Retain the
 * overview's hasMore flag: this proof covers only the original selection. */
export async function recheckOriginalConflictStock(
  state: SalesOrderFulfilmentState,
  original: FulfilmentConflictPiece[],
  expectedRevision: number,
  options: { signal?: AbortSignal; fetcher?: typeof fetch } = {},
): Promise<{
  state: SalesOrderFulfilmentState;
  originalStockVerified: boolean;
}> {
  if (!state.hasMore) return { state, originalStockVerified: true };
  if (
    state.piecePagingVersion !== 1 ||
    state.order.revision !== expectedRevision ||
    state.order.status !== "open" ||
    state.reservationReviewRequired
  )
    return { state, originalStockVerified: false };
  const verified = new Map<
    string,
    SalesOrderFulfilmentState["pieces"][number]
  >();
  // Keep concurrent reads bounded even for a larger multi-line invoice.
  for (let i = 0; i < original.length; i += 4) {
    await Promise.all(
      original.slice(i, i + 4).map(async (old) => {
        const filters = {
          line: old.lineId,
          orderRevision: expectedRevision,
          fulfilmentRevision: state.revision,
          ...(old.barcode ? { barcode: old.barcode } : {}),
        };
        let page = await loadOrderPiecePage(
          state.order.entity,
          state.order.id,
          filters,
          options,
        );
        for (;;) {
          if (page.orderStatus !== "open" || page.reservationReviewRequired)
            throw Error(
              "The original order changed during its stock recheck. Reload before selecting a replacement.",
            );
          const found = page.pieces.find((piece) => piece.id === old.id);
          if (found) {
            verified.set(found.id, found);
            break;
          }
          if (!page.next) break;
          page = await loadOrderPiecePage(
            state.order.entity,
            state.order.id,
            {
              ...filters,
              after: page.next,
              snapshot: page.snapshot,
            },
            options,
          );
        }
      }),
    );
  }
  const originalIds = new Set(original.map((piece) => piece.id));
  return {
    state: {
      ...state,
      pieces: [
        ...state.pieces.filter((piece) => !originalIds.has(piece.id)),
        ...verified.values(),
      ],
    },
    originalStockVerified: true,
  };
}
