import { readFulfilmentSource } from "@/lib/threadflo/sales-fulfilment-source";
import { readyOrderQuantities } from "@/lib/threadflo/sales-fulfilment";
import type { UnplannedOrder } from "./demand-planning";

/** The fulfilment entry needs the real whole SO, not an invented ready-made
 * count inferred from the Make-only pending-demand projection. */
export function fulfilmentPlanningSource(
  value: unknown,
  source: UnplannedOrder,
  entity: string,
) {
  const state = readFulfilmentSource(value, source.id, entity);
  if (
    state.order.status !== "open" ||
    state.order.revision !== source.revision ||
    source.lines.some((line) => {
      const original = state.order.lines.find((row) => row.id === line.id);
      return (
        !original ||
        original.kind !== "custom" ||
        original.fulfilment !== "Make" ||
        original.quantity - original.cancelled - original.invoiced + 0.001 <
          line.quantity
      );
    })
  )
    throw Error(
      "Sales demand changed. Return to fulfilment and reload before planning.",
    );
  const ready = state.order.lines.filter((line) => line.kind === "ready"),
    excluded = ready.reduce(
      (total, line) => total + line.quantity - line.cancelled,
      0,
    ),
    available = readyOrderQuantities(state.order.lines, state.pieces),
    alreadyAvailable =
      !state.hasMore &&
      ready.every(
        (line) =>
          (available[line.id] || 0) + line.invoiced + 0.001 >=
          line.quantity - line.cancelled,
      );
  return { state, excluded, alreadyAvailable };
}
export type FulfilmentPlanningSource = ReturnType<
  typeof fulfilmentPlanningSource
>;
