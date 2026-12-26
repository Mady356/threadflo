import {
  readyOrderQuantities,
  matchesOrderPiece,
  type SalesOrderFulfilmentState,
} from "./sales-fulfilment";
import type { SalesOrderLine } from "./sales-order";
const sum = (values: number[]) =>
  Number(values.reduce((a, b) => a + b, 0).toFixed(3));
const open = (line: SalesOrderLine) =>
  Math.max(0, line.quantity - line.invoiced - line.cancelled);
const word = (value: number) =>
  [
    "zero",
    "one",
    "two",
    "three",
    "four",
    "five",
    "six",
    "seven",
    "eight",
    "nine",
    "ten",
  ][value] || String(value);
const unitName = (unit: string) =>
  ["pc", "pcs", "piece", "pieces"].includes(unit.toLowerCase())
    ? "pieces"
    : unit;
/** Only the exact current-order reservation projection can name held stock.
 * A bounded piece preview may omit a reservation; do not invent its barcode. */
export function fulfilmentHeldBarcodes(
  state: SalesOrderFulfilmentState,
  lineIds: string[],
): string[] | null {
  if (state.sourceProjectionVersion !== 1) return null;
  const reservations = state.reservations.filter((r) =>
    lineIds.includes(r.line_id),
  );
  const barcodes: string[] = [];
  for (const reservation of reservations) {
    const line = state.order.lines.find((l) => l.id === reservation.line_id);
    const piece = state.pieces.find((p) => p.id === reservation.stock_id);
    if (
      !line ||
      !piece ||
      !piece.barcode ||
      !matchesOrderPiece(line, piece) ||
      !Number.isFinite(reservation.quantity) ||
      reservation.quantity <= 0 ||
      reservation.quantity > piece.quantity
    )
      return null;
    if (!barcodes.includes(piece.barcode)) barcodes.push(piece.barcode);
  }
  return barcodes;
}
export function fulfilmentQuantityText(
  lines: SalesOrderLine[],
  quantity: (line: SalesOrderLine) => number = (line) => line.quantity,
) {
  const units = new Map<string, number>();
  for (const line of lines) {
    const key = unitName(line.unit);
    units.set(key, sum([units.get(key) || 0, quantity(line)]));
  }
  return [...units]
    .filter(([, n]) => n > 0 || [...units.values()].every((v) => !v))
    .map(([unit, n]) => `${n} ${unit === "pieces" && n === 1 ? "piece" : unit}`)
    .join(" + ");
}

/** Source-only F family projection. A quote/plan is not a receipt, invoice or
 * physical handover. Eligibility always remains a separate available pool. */
export function fulfilmentOverview(state: SalesOrderFulfilmentState) {
  const order = state.order,
    available = readyOrderQuantities(order.lines, state.pieces),
    plans = state.overview?.plans || [];
  const ordered = sum(order.lines.map((l) => l.quantity)),
    remaining = sum(order.lines.map(open)),
    invoiced = sum(order.lines.map((l) => l.invoiced)),
    ready = sum(Object.values(available)),
    awaiting = sum(
      order.lines.map((l) => Math.max(0, open(l) - (available[l.id] || 0))),
    ),
    handedKnown =
      state.sourceProjectionVersion === 1 &&
      state.invoices.every(
        (i) =>
          Number.isFinite(i.handed) &&
          Number(i.handed) >= 0 &&
          Number(i.handed) <= Number(i.quantity),
      ) &&
      order.lines.every(
        (l) =>
          Math.abs(
            sum(
              state.invoices
                .filter((i) => i.lineId === l.id)
                .map((i) => Number(i.quantity)),
            ) - l.invoiced,
          ) < 0.001,
      ),
    handed = handedKnown
      ? sum(state.invoices.map((i) => Number(i.handed)))
      : null,
    handoverPending = handedKnown
      ? sum(
          state.invoices.map((i) =>
            Math.max(0, Number(i.quantity) - Number(i.handed)),
          ),
        )
      : null,
    held = sum(state.reservations.map((r) => Number(r.quantity))),
    make = order.lines.filter(
      (l) => l.kind === "custom" && l.fulfilment === "Make",
    ),
    planned = sum(
      make.map((l) =>
        Math.min(
          l.quantity - l.cancelled,
          sum(
            plans
              .filter((p) => p.lineId === l.id)
              .map((p) => Number(p.quantity)),
          ),
        ),
      ),
    ),
    unplanned = state.overview
      ? (state.overview.workState?.unplanned ??
        sum(
          make.map((l) =>
            Math.max(
              0,
              l.quantity -
                l.cancelled -
                Math.max(
                  l.invoiced,
                  sum(
                    plans
                      .filter((p) => p.lineId === l.id)
                      .map((p) => Number(p.quantity)),
                  ),
                ),
            ),
          ),
        ))
      : null;
  // Custom pieces still to be made: ordered, not invoiced, not yet received.
  const toMake = sum(
    make.map((l) => Math.max(0, open(l) - (available[l.id] || 0))),
  );
  const planIds = [
    ...new Set(
      plans.flatMap((p) => (p.productionOrderId ? [p.productionOrderId] : [])),
    ),
  ];
  const source = order.lines.find(
    (l) => l.fulfilment === "Source" && open(l) > 0,
  );
  const base = `/sales/orders/fulfilment?id=${order.id}&entity=${order.entity}`,
    planHref = `/production?section=orders&entity=${order.entity}&sourceOrder=${order.id}&sourceContext=fulfilment`,
    linkedPlanHref =
      planIds.length === 1
        ? `/production?section=orders&entity=${order.entity}&order=${planIds[0]}&returnTo=${encodeURIComponent(`/sales/orders/fulfilment?id=${order.id}&entity=${order.entity}`)}` + (order.lines.some(line => line.kind === "ready" && line.invoiced > 0) && plans.some(plan => plan.issued) ? "&salesSummary=" + order.id : "")
        : `/production?section=orders&entity=${order.entity}&sourceOrderFilter=${order.id}&returnTo=${encodeURIComponent(`/sales/orders/fulfilment?id=${order.id}&entity=${order.entity}`)}`;
  const pendingVisits = [
    ...new Set(
      state.invoices
        .filter(
          (i) => Math.max(0, Number(i.quantity) - Number(i.handed || 0)) > 0,
        )
        .map((i) => i.visitId),
    ),
  ];
  let action: {
    kind: "reserve" | "invoice" | "link";
    label: string;
    href?: string;
    disabled?: boolean;
  } = {
    kind: "link",
    label: "Review invoice progress",
    href: `${base}&view=progress`,
  };
  if (handoverPending && pendingVisits.length)
    action = {
      kind: "link",
      label: `Hand over ${handoverPending} ${handoverPending === 1 ? "piece" : "pieces"}`,
      href:
        pendingVisits.length === 1
          ? `${base}&view=handover&visit=${pendingVisits[0]}`
          : `${base}&view=progress`,
    };
  else if (
    remaining > 0 &&
    ready > 0 &&
    (state.preference === "partial" || ready >= remaining)
  )
    action = {
      kind: "invoice",
      label: invoiced
        ? `Invoice remaining ${word(ready)}`
        : state.preference === "together" && ready >= remaining
          ? `Invoice all ${word(ready)} pieces`
          : `Invoice ${ready} ready pieces`,
    };
  else if (remaining > 0 && held >= ready && unplanned)
    action = {
      kind: "link",
      label: invoiced
        ? "Create Production Order"
        : "Create Production Order",
      href: planHref,
    };
  else if (remaining > 0 && held >= ready && planIds.length)
    action = {
      kind: "link",
      label:
        planIds.length === 1
          ? "View Production Order"
          : "View Production Orders",
      href: linkedPlanHref,
    };
  else if (remaining > 0 && ready > 0)
    action = { kind: "reserve", label: `Hold ${ready} ready pieces` };
  else if (remaining > 0 && unplanned)
    action = {
      kind: "link",
      label: "Create Production Order",
      href: planHref,
    };
  else if (remaining > 0 && planIds.length)
    action = {
      kind: "link",
      label:
        planIds.length === 1
          ? "View Production Order"
          : "View Production Orders",
      href: linkedPlanHref,
    };
  else if (source)
    action = {
      kind: "link",
      label: "Item received",
      href: `${base}&view=source&line=${source.id}`,
    };
  else if (remaining > 0)
    // Nothing to hold, invoice or plan yet: the page only offers Done.
    action = { kind: "link", label: "Done", href: "/sales/orders" };
  if (order.status === "cancelled")
    action = {
      kind: "link",
      label: "Review invoice progress",
      href: `${base}&view=progress`,
    };
  if (
    !remaining &&
    handedKnown &&
    !handoverPending &&
    state.preference === "together"
  )
    action.label = "Review invoice status";
  if (
    action.kind === "invoice" &&
    !invoiced &&
    held > 0 &&
    held === ready &&
    state.preference === "partial"
  )
    action.label = `Invoice ${held} held pieces`;
  const pieceOnly = order.lines.every((l) => unitName(l.unit) === "pieces");
  if (!pieceOnly) {
    if (action.kind === "reserve") action.label = "Hold ready items";
    else if (action.kind === "invoice") action.label = "Invoice ready items";
    else if (action.href === planHref) action.label = "Plan production";
    else if (action.href?.includes("view=handover"))
      action.label = "Hand over";
  }
  let status = "Open";
  if (order.status === "cancelled") status = "Cancelled";
  else if (!remaining && !handoverPending && handedKnown) status = "Complete";
  else if (!remaining) status = "Invoiced · waiting for collection";
  else if (handoverPending) status = "Partially invoiced";
  else if (invoiced && ready >= remaining)
    status = !pieceOnly
      ? "Remaining items ready"
      : handed
        ? `${handed} handed over · ${ready} ready`
        : `Last ${remaining} ready`;
  else if (handed) status = "Partially handed over";
  else if (ready >= remaining)
    status = pieceOnly ? `All ${remaining} pieces ready` : "All ready";
  else if (held)
    status = pieceOnly
      ? `${held} held · ${Math.max(0, remaining - Math.max(held, ready))} not ready`
      : "Items held";
  else if (state.preference === "partial" && ready > 0)
    status = pieceOnly
      ? `${ready} ready · ${remaining - ready} not ready`
      : "Partial delivery";
  else if (pieceOnly && toMake > 0)
    status = `Open · ${toMake} ${toMake === 1 ? "piece" : "pieces"} to make`;
  const groups = [
    {
      key: "ready",
      title: "Ready-made",
      lines: order.lines.filter((l) => l.kind === "ready"),
    },
    { key: "make", title: "Custom garments", lines: make },
    ...order.lines
      .filter((l) => l.kind === "custom" && l.fulfilment !== "Make")
      .map((l) => ({ key: l.id, title: l.name, lines: [l] })),
  ]
    .filter((g) => g.lines.length)
    .map((group) => {
      const quantity = sum(group.lines.map((l) => l.quantity)),
        pending = sum(group.lines.map(open)),
        count = sum(group.lines.map((l) => available[l.id] || 0)),
        billed = sum(group.lines.map((l) => l.invoiced)),
        delivered = handedKnown
          ? sum(
              state.invoices
                .filter((i) => group.lines.some((l) => l.id === i.lineId))
                .map((i) => Number(i.handed)),
            )
          : null,
        returned = sum(
          state.invoices
            .filter((i) => group.lines.some((l) => l.id === i.lineId))
            .map((i) => Number(i.returned || 0)),
        ),
        reserved = sum(
          state.reservations
            .filter((r) => group.lines.some((l) => l.id === r.line_id))
            .map((r) => Number(r.quantity)),
        ),
        allocated = sum(
          plans
            .filter((p) => group.lines.some((l) => l.id === p.lineId))
            .map((p) => Number(p.quantity)),
        ),
        unit = [...new Set(group.lines.map((l) => l.unit))];
      const heldBarcodes = fulfilmentHeldBarcodes(
        state,
        group.lines.map((l) => l.id),
      );
      const billedReferences = [
        ...new Set(
          state.invoices
            .filter((i) => group.lines.some((l) => l.id === i.lineId))
            .map((i) => i.reference)
            .filter(Boolean),
        ),
      ];
      let detail = billed
        ? delivered === null
          ? `${billed} invoiced`
          : !remaining && handoverPending === 0 && billedReferences.length === 1
            ? `${delivered} handed over · ${billedReferences[0]}`
            : `${billed} invoiced · ${delivered ? `${delivered} handed over` : "to be collected"}`
        : reserved
          ? heldBarcodes?.length
            ? `${reserved} held · ${heldBarcodes.join(" / ")}`
            : `${reserved} held`
          : count
            ? `${count} ready · not held`
            : group.key === "make"
              ? state.overview
                ? `${quantity} to make · not planned yet`
                : `${quantity} to make`
              : group.lines[0].fulfilment === "Source"
                ? "Waiting for the supplier"
                : "No pieces ready yet";
      if (group.key === "make" && allocated && !billed) {
        const references = [
          ...new Set(
            plans
              .filter((p) => group.lines.some((l) => l.id === p.lineId))
              .map((p) => p.reference)
              .filter(Boolean),
          ),
        ].join(" · ");
        detail = count
          ? `${count} received`
          : allocated < pending
            ? `${pending - allocated} to make · ${allocated} planned`
            : [`${allocated} planned`, references].filter(Boolean).join(" · ");
      }
      if (group.key === "make" && count > 0 && !billed && state.sourceProjectionVersion === 1) {
        const received = state.pieces.filter(piece => group.lines.some(line =>
          piece.allocated_line === line.id && matchesOrderPiece(line, piece)));
        const barcodes = received.map(piece => piece.barcode);
        if (barcodes.length <= 3 && barcodes.every(Boolean) && new Set(barcodes).size === barcodes.length &&
            received.every(piece => piece.quantity === 1) && received.length === count)
          detail = `${count} received · ${barcodes.join(" / ")}`;
      }
      if (returned) detail += ` · ${returned} returned`;
      return {
        ...group,
        quantity,
        pending,
        count,
        billed,
        delivered,
        reserved,
        allocated,
        amount: group.lines.reduce(
          (n, l) => n + l.quantity * l.estimatedRate,
          0,
        ),
        unit: unit.length === 1 ? unit[0] : null,
        detail,
      };
    });
  return {
    ordered,
    available,
    awaiting,
    awaitingLabel: fulfilmentQuantityText(order.lines, (l) =>
      Math.max(0, open(l) - (available[l.id] || 0)),
    ),
    remaining,
    invoiced,
    ready,
    cumulativeReady: sum([invoiced, ready]),
    handed,
    handoverPending,
    held,
    planned,
    unplanned,
    planHref,
    linkedPlanHref,
    planIds,
    groups,
    status,
    action,
    base,
    pieceOnly,
    orderedLabel: fulfilmentQuantityText(order.lines),
    cumulativeReadyLabel: fulfilmentQuantityText(
      order.lines,
      (l) => l.invoiced + (available[l.id] || 0),
    ),
    remainingLabel: fulfilmentQuantityText(order.lines, open),
  };
}
