import type { SalesOrder } from "./sales-order";
export const workOptions = [
  ["production", "Needs production"],
  ["purchase", "Needs purchase"],
  ["ready", "Ready to invoice"],
  ["awaiting", "Awaiting fulfillment"],
] as const;
export const orderSortOptions = [
  ["newest", "Newest first"],
  ["oldest", "Oldest first"],
  ["due", "Due soon"],
  ["customer", "Customer name A–Z"],
] as const;
export type OrderWorkFilters = {
  work: string[];
  statuses: string[];
  customer: string;
  from: string;
  to: string;
  sort: string;
};
export const emptyOrderWorkFilters: OrderWorkFilters = {
  work: [],
  statuses: ["open"],
  customer: "",
  from: "",
  to: "",
  sort: "newest",
};
export type OrderWorkState = {
  ordered: number;
  invoiced: number;
  remaining: number;
  quantities: Record<string, number>;
  needsProduction: number;
  needsPurchase: number;
  readyToInvoice: boolean;
  awaitingFulfilment: boolean;
  planned?: number;
  unplanned?: number;
  reserved?: number;
};
export function validOrderWorkFilters(
  value: unknown,
): value is OrderWorkFilters {
  if (!value || typeof value !== "object") return false;
  const f = value as OrderWorkFilters;
  const day = (v: unknown) =>
    typeof v === "string" &&
    (v === "" ||
      (/^\d{4}-\d{2}-\d{2}$/.test(v) &&
        Number.isFinite(Date.parse(v)) &&
        new Date(v).toISOString().slice(0, 10) === v));
  return (
    Object.keys(f).every((k) =>
      ["work", "statuses", "customer", "from", "to", "sort"].includes(k),
    ) &&
    Array.isArray(f.work) &&
    f.work.length <= 4 &&
    new Set(f.work).size === f.work.length &&
    f.work.every((x) => workOptions.some(([key]) => key === x)) &&
    Array.isArray(f.statuses) &&
    f.statuses.length <= 2 &&
    new Set(f.statuses).size === f.statuses.length &&
    f.statuses.every((x) => ["open", "partial"].includes(x)) &&
    typeof f.customer === "string" &&
    f.customer.length <= 100 &&
    day(f.from) &&
    day(f.to) &&
    (!f.from || !f.to || f.from <= f.to) &&
    orderSortOptions.some(([key]) => key === f.sort)
  );
}
export function orderWorkSummary(
  order: SalesOrder,
  state?: OrderWorkState,
  productionView = false,
) {
  const quantities =
    state?.quantities ||
    Object.fromEntries(
      [...new Set(order.lines.map((l) => l.unit))].map((unit) => [
        unit,
        order.lines
          .filter((l) => l.unit === unit)
          .reduce(
            (n, l) => n + Math.max(0, l.quantity - l.invoiced - l.cancelled),
            0,
          ),
      ]),
    );
  const onlyCustom = order.lines.every((line) => line.kind === "custom"),
    quantity = Object.entries(quantities)
      .filter(([, n]) => Number(n) > 0)
      .map(([unit, n]) =>
        ["pcs", "pc", "piece", "pieces"].includes(unit.toLowerCase())
          ? `${n}${onlyCustom ? " custom" : ""} ${Number(n) === 1 ? "piece" : "pieces"}`
          : `${n} ${unit}`,
      )
      .join(" + ");
  // Missing inventory evidence must not claim that a catalogue description is
  // received or ready. Native summaries come from the scoped worklist read.
  if (!state) return quantity;
  if (
    productionView &&
    typeof state.planned === "number" &&
    typeof state.unplanned === "number"
  )
    return [
      `${state.unplanned} custom ${state.unplanned === 1 ? "piece" : "pieces"} to plan`,
      state.planned > 0 ? `${state.planned} planned` : "",
    ]
      .filter(Boolean)
      .join(" · ");
  if (
    typeof state.planned === "number" &&
    state.planned > 0 &&
    typeof state.unplanned === "number"
  )
    return `${quantity} · ${state.planned} planned${state.unplanned > 0 ? ` · ${state.unplanned} to plan` : ""}`;
  if (typeof state.unplanned === "number" && state.unplanned > 0)
    return `${quantity} · ${state.unplanned} custom ${state.unplanned === 1 ? "piece needs" : "pieces need"} planning`;
  if (
    order.lines.every((line) => line.kind === "ready") &&
    Number.isFinite(state.reserved) &&
    state.reserved! >= 0
  )
    return `${quantity.replace(/ pieces$/, " ready-made pieces").replace(/ piece$/, " ready-made piece")} · ${state.reserved ? `${state.reserved} reserved` : "not reserved"}`;
  const needs = [];
  if (state.needsProduction > 0)
    needs.push(
      `${state.needsProduction === state.remaining ? "" : state.needsProduction + " "}needs production`,
    );
  if (state.needsPurchase > 0)
    needs.push(
      `${state.needsPurchase === state.remaining ? "" : state.needsPurchase + " "}needs purchase`,
    );
  return `${quantity} · ${needs.join(" · ") || (state.readyToInvoice ? "ready to invoice" : "awaiting fulfillment")}`;
}

/** Short row text on the grouped Sales Orders list: "5 pcs · 1 to make". */
export function orderRowSummary(order: SalesOrder, state?: OrderWorkState) {
  const open = order.lines.reduce(
      (n, l) => n + Math.max(0, l.quantity - l.invoiced - l.cancelled),
      0,
    ),
    onlyCustom = order.lines.every((line) => line.kind === "custom"),
    toMake = Number(state?.unplanned) || Number(state?.needsProduction) || 0,
    pieces = onlyCustom
      ? `${open} custom ${open === 1 ? "piece" : "pieces"}`
      : `${open} pcs`;
  return toMake > 0 && !onlyCustom ? `${pieces} · ${toMake} to make` : pieces;
}
