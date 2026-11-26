import type { SalesOrder } from "./sales-order";
import { orderQuantities } from "./sales-order";
import { quantityUnit } from "./quantity-unit";

type Plan = {
  lineId: string;
  quantity: number;
  reference?: string;
  issued?: boolean;
};

/** Read-only O29 presentation. Closed lines cannot appear as remaining work;
 * a saved plan alone is not evidence that work has started. */
export function orderActionsDisplay(
  order: SalesOrder,
  plans: readonly Plan[] | null | undefined,
) {
  const actualPlans = (plans || []).filter((plan) =>
    order.lines.some((line) => line.id === plan.lineId),
  );
  const remaining = (line: SalesOrder["lines"][number]) =>
    Math.max(0, line.quantity - line.invoiced - line.cancelled);
  const custom = order.lines
    .filter((line) => line.kind === "custom" && remaining(line) > 0)
    .map((line) => {
      const linked = actualPlans.filter((plan) => plan.lineId === line.id);
      const started = linked.some((plan) => plan.issued === true);
      const references = [
        ...new Set(linked.map((plan) => plan.reference).filter(Boolean)),
      ];
      return {
        id: line.id,
        name: line.name,
        remaining: remaining(line),
        started,
        planText: references.length
          ? `${references.join(" · ")} ${started ? "started" : "planned"}`
          : "",
      };
    });
  const ready = new Map<string, number>();
  for (const line of order.lines) {
    if (line.kind !== "ready" || remaining(line) <= 0) continue;
    const unit = quantityUnit(line.unit);
    ready.set(unit, (ready.get(unit) || 0) + remaining(line));
  }
  return {
    ...orderQuantities(order),
    workStarted: actualPlans.some((plan) => plan.issued === true),
    hasPlan: actualPlans.length > 0,
    custom,
    ready: [...ready].map(([unit, quantity]) => ({
      unit,
      quantity,
      label:
        unit === "pcs"
          ? `${quantity} ready-made ${quantity === 1 ? "piece" : "pieces"} still unbilled`
          : `${quantity}${unit ? ` ${unit}` : " (unit not recorded)"} ready-made still unbilled`,
    })),
  };
}
