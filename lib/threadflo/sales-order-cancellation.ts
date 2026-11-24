import type { SalesOrder } from "./sales-order";

const pieceUnits = new Set(["pc", "pcs", "piece", "pieces"]);
const rounded = (value: number) => Number(value.toFixed(3));

/** Never label metres, sets or mixed-unit demand as a number of pieces. */
export function cancellationQuantity(
  order: SalesOrder,
  field: "open" | "invoiced" | "cancelled",
  descriptor = "",
) {
  const totals = new Map<string, number>();
  for (const line of order.lines) {
    const amount =
      field === "open"
        ? Math.max(0, line.quantity - line.invoiced - line.cancelled)
        : line[field];
    if (!amount) continue;
    const unit = pieceUnits.has(line.unit.toLowerCase()) ? "pieces" : line.unit;
    totals.set(unit, rounded((totals.get(unit) || 0) + amount));
  }
  return (
    [...totals]
      .map(
        ([unit, amount]) =>
          `${amount} ${descriptor ? descriptor + " " : ""}${unit === "pieces" && amount === 1 ? "piece" : unit}`,
      )
      .join(" + ") || `0 ${descriptor ? descriptor + " " : ""}pieces`
  );
}

export function cancellationBreakdown(order: SalesOrder) {
  const totals = new Map<string, number>();
  for (const line of order.lines) {
    const amount = Math.max(0, line.quantity - line.invoiced - line.cancelled);
    if (!amount) continue;
    const kind = line.kind === "custom" ? "custom" : "ready-made";
    const label = pieceUnits.has(line.unit.toLowerCase())
      ? kind
      : `${line.unit} ${kind}`;
    totals.set(label, rounded((totals.get(label) || 0) + amount));
  }
  return (
    [...totals].map(([label, amount]) => `${amount} ${label}`).join(" + ") ||
    "No outstanding quantities"
  );
}
