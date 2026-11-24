import {
  matchesOrderPiece,
  type SalesOrderFulfilmentState,
} from "./sales-fulfilment";
export type FulfilmentSelection = Record<
  string,
  { lineId: string; quantity: number }
>;
/** Display-only proof: free/reserved status alone is not an own-order hold. */
export function isHeldFulfilmentSelection(
  state: SalesOrderFulfilmentState,
  selection: FulfilmentSelection,
) {
  const entries = Object.entries(selection);
  return (
    state.sourceProjectionVersion === 1 &&
    entries.length > 0 &&
    entries.every(([stockId, choice]) => {
      const piece = state.pieces.find((p) => p.id === stockId);
      const line = state.order.lines.find((l) => l.id === choice.lineId);
      return Boolean(
        piece &&
          line &&
          matchesOrderPiece(line, piece) &&
          Number.isFinite(choice.quantity) &&
          choice.quantity > 0 &&
          choice.quantity <= piece.quantity &&
          state.reservations.some(
            (r) =>
              r.stock_id === stockId &&
              r.line_id === choice.lineId &&
              r.quantity >= choice.quantity,
          ),
      );
    })
  );
}
import { quantityUnit } from "./quantity-unit";
export const fulfilmentQuantityStep = (unit: string) =>
  ["m", "kg", "g", "l"].includes(quantityUnit(unit)) ? 0.001 : 1;
const open = (line: SalesOrderFulfilmentState["order"]["lines"][number]) =>
  Math.max(0, line.quantity - line.invoiced - line.cancelled);
/** An explicit protocol capability, not permission to split serialized pieces.
 * V2 preserves received Source/Make lineage as well as ready aggregate lots. */
const canSplitLot = (
  state: SalesOrderFulfilmentState,
  line: SalesOrderFulfilmentState["order"]["lines"][number],
  piece: SalesOrderFulfilmentState["pieces"][number],
) =>
  piece.serialized !== true &&
  (state.reservationBalanceVersion === 2 ||
    (state.reservationBalanceVersion === 1 && line.kind === "ready"));
/** Picker candidates are not only the initial suggested allocation. Staff
 * may deselect a suggested barcode and choose a different eligible one. */
export function fulfilmentCandidates(
  state: SalesOrderFulfilmentState,
  purpose: "reserve" | "invoice",
): FulfilmentSelection {
  const result: FulfilmentSelection = {};
  for (const p of state.pieces) {
    if (
      purpose === "reserve" &&
      (!p.barcode || state.reservations.some((r) => r.stock_id === p.id))
    )
      continue;
    const line = [...state.order.lines]
      .sort(
        (a, b) =>
          Number(Boolean(b.colour)) +
          Number(Boolean(b.size)) -
          Number(Boolean(a.colour)) -
          Number(Boolean(a.size)),
      )
      .find(
        (l) =>
          matchesOrderPiece(l, p) &&
          open(l) >
            (purpose === "reserve"
              ? state.reservations
                  .filter((r) => r.line_id === l.id)
                  .reduce((n, r) => n + r.quantity, 0)
              : 0),
      );
    if (!line) continue;
    const max = Math.min(
      p.quantity,
      open(line) -
        (purpose === "reserve"
          ? state.reservations
              .filter((r) => r.line_id === line.id)
              .reduce((n, r) => n + r.quantity, 0)
          : 0),
    );
    if (
      max < p.quantity &&
      purpose === "reserve" &&
      !canSplitLot(state, line, p)
    )
      continue;
    result[p.id] = { lineId: line.id, quantity: max };
  }
  return result;
}
/** Suggest only bounded actual stock, never a quoted/planned item. Whole
 * identified pieces stay whole. Legacy lots may invoice an explicit quantity;
 * a partial ready-lot hold requires the explicit reservation-balance protocol. */
export function suggestFulfilmentSelection(
  state: SalesOrderFulfilmentState,
  purpose: "reserve" | "invoice",
): FulfilmentSelection {
  const used = new Set<string>(),
    result: FulfilmentSelection = {};
  const lines = [...state.order.lines].sort(
    (a, b) =>
      Number(Boolean(b.colour)) +
      Number(Boolean(b.size)) -
      Number(Boolean(a.colour)) -
      Number(Boolean(a.size)),
  );
  for (const line of lines) {
    let remaining = open(line);
    if (purpose === "reserve")
      remaining -= state.reservations
        .filter((r) => r.line_id === line.id)
        .reduce((n, r) => n + Number(r.quantity), 0);
    const pieces =
      purpose === "invoice"
        ? [...state.pieces].sort(
            (a, b) =>
              Number(state.reservations.some((r) => r.stock_id === b.id)) -
              Number(state.reservations.some((r) => r.stock_id === a.id)),
          )
        : state.pieces;
    for (const piece of pieces) {
      if (
        remaining <= 0 ||
        used.has(piece.id) ||
        !matchesOrderPiece(line, piece)
      )
        continue;
      if (
        purpose === "reserve" &&
        (!piece.barcode ||
          state.reservations.some((r) => r.stock_id === piece.id) ||
          (piece.quantity > remaining && !canSplitLot(state, line, piece)))
      )
        continue;
      const quantity = Math.min(remaining, piece.quantity);
      result[piece.id] = { lineId: line.id, quantity };
      used.add(piece.id);
      remaining = Number((remaining - quantity).toFixed(3));
    }
  }
  return result;
}
export function validFulfilmentSelection(
  state: SalesOrderFulfilmentState,
  selection: FulfilmentSelection,
  purpose: "reserve" | "invoice",
) {
  const entries = Object.entries(selection);
  if (
    state.sourceProjectionVersion !== 1 ||
    state.reservationReviewRequired ||
    (state.hasMore && state.piecePagingVersion !== 1) ||
    !entries.length ||
    entries.length > (purpose === "reserve" ? 100 : 150)
  )
    return false;
  const totals = new Map<string, number>();
  for (const [id, chosen] of entries) {
    const stock = state.pieces.find((p) => p.id === id),
      line = state.order.lines.find((l) => l.id === chosen.lineId);
    if (
      !stock ||
      !line ||
      !matchesOrderPiece(line, stock) ||
      !Number.isFinite(chosen.quantity) ||
      chosen.quantity <= 0 ||
      chosen.quantity > stock.quantity ||
      Math.abs(chosen.quantity * 1000 - Math.round(chosen.quantity * 1000)) >
        1e-6
    )
      return false;
    if (
      fulfilmentQuantityStep(line.unit) === 1 &&
      !Number.isInteger(chosen.quantity)
    )
      return false;
    if (
      purpose === "reserve" &&
      (!stock.barcode ||
        (chosen.quantity !== stock.quantity &&
          !canSplitLot(state, line, stock)) ||
        state.reservations.some((r) => r.stock_id === stock.id))
    )
      return false;
    totals.set(line.id, (totals.get(line.id) || 0) + chosen.quantity);
  }
  return state.order.lines.every((l) => {
    const total = totals.get(l.id) || 0,
      sourceHeld = state.reservations
        .filter((r) => r.line_id === l.id)
        .reduce((n, r) => n + Number(r.quantity), 0),
      selectedHeld = entries
        .filter(([, c]) => c.lineId === l.id)
        .reduce(
          (n, [id, c]) =>
            n +
            Math.min(
              c.quantity,
              state.reservations
                .filter((r) => r.line_id === l.id && r.stock_id === id)
                .reduce((sum, r) => sum + Number(r.quantity), 0),
            ),
          0,
        ),
      held =
        purpose === "reserve"
          ? state.reservations
              .filter((r) => r.line_id === l.id)
              .reduce((n, r) => n + Number(r.quantity), 0)
          : 0;
    return (
      total + held <= open(l) + 0.001 &&
      (purpose !== "invoice" ||
        sourceHeld - selectedHeld <= open(l) - total + 0.001) &&
      (purpose !== "invoice" ||
        state.preference !== "together" ||
        Math.abs(total - open(l)) < 0.001)
    );
  });
}
