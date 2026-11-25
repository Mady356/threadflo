import type { SalesVisit } from "./sales-visit";
import type { SalesOrderFulfilmentState } from "./sales-fulfilment";
import { readFulfilmentSource } from "./sales-fulfilment-source";
import { quantityUnit } from "./quantity-unit";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Compact F checkout is only a presentation of an uncomplicated actual SO
 * allocation. Complex financial states retain the complete existing checkout. */
export function orderCheckoutSourceId(visit: SalesVisit): string | null {
  const doc = visit.document,
    lines = doc.lines;
  const source = String(lines[0]?.sourceSalesOrderId || "");
  if (
    !uuid.test(source) ||
    !lines.length ||
    visit.exchange ||
    doc.h.sale_type !== "Retail" ||
    !doc.h.tax_inclusive ||
    visit.payments.length > 1 ||
    visit.credits?.length ||
    doc.h.apply_return_credit ||
    ["discount_ch", "freight", "packing", "other_ch", "tcs", "tds"].some(
      (key) => Number(doc.h[key]),
    ) ||
    lines.some(
      (line) =>
        line.sourceSalesOrderId !== source ||
        line.serviceOnly ||
        Number(line.disc) ||
        !uuid.test(String(line.stockId || "")) ||
        !uuid.test(String(line.sourceSalesOrderLineId || "")) ||
        line.priceKnown === false ||
        quantityUnit(line.unit) !== "pcs",
    )
  )
    return null;
  return source;
}
export function readOrderCheckoutSource(value: unknown, visit: SalesVisit) {
  const id = orderCheckoutSourceId(visit);
  if (!id) throw Error("Open the complete checkout to review this invoice.");
  const source = readFulfilmentSource(
    value,
    id,
    String(visit.document.h.company_entity_id),
  );
  if (
    source.sourceProjectionVersion !== 1 ||
    source.order.customer.id !== visit.document.h.party ||
    source.order.status !== "open" ||
    source.reservationReviewRequired
  )
    throw Error(
      "The original Sales Order allocation must be reviewed before this invoice.",
    );
  const totals = new Map<string, number>();
  for (const line of visit.document.lines) {
    const original = source.order.lines.find(
      (row) => row.id === line.sourceSalesOrderLineId,
    );
    if (
      !original ||
      line.sourceSalesOrderRevision !== source.order.revision ||
      quantityUnit(original.unit) !== "pcs" ||
      !Number.isSafeInteger(Number(line.qty)) ||
      Number(line.qty) <= 0
    )
      throw Error(
        "The original Sales Order version changed. Reopen its exact remaining quantities.",
      );
    totals.set(original.id, (totals.get(original.id) || 0) + Number(line.qty));
  }
  if (
    source.order.lines.some(
      (line) =>
        (totals.get(line.id) || 0) >
        line.quantity - line.invoiced - line.cancelled,
    )
  )
    throw Error(
      "The selected invoice exceeds this order's actual remaining quantities.",
    );
  const used = new Set<string>();
  for (const allocation of visit.advanceAllocations || []) {
    const advance = source.advances.find((row) => row.id === allocation.id);
    if (
      !advance ||
      used.has(allocation.id) ||
      !Number.isFinite(allocation.amount) ||
      allocation.amount <= 0 ||
      Math.abs(allocation.amount * 100 - Math.round(allocation.amount * 100)) >
        1e-6 ||
      allocation.amount > advance.remaining
    )
      throw Error(
        "The original order advance changed. Review its actual available balance.",
      );
    used.add(allocation.id);
  }
  return source;
}
export function orderCheckoutPresentation(
  visit: SalesVisit,
  source: SalesOrderFulfilmentState,
) {
  const lines = visit.document.lines,
    order = source.order;
  const count = lines.reduce((sum, line) => sum + Number(line.qty), 0);
  const open = order.lines.reduce(
    (sum, line) => sum + line.quantity - line.invoiced - line.cancelled,
    0,
  );
  const priorCount = order.lines.reduce((sum, line) => sum + line.invoiced, 0);
  const remainingLines = order.lines.filter(
    (line) =>
      line.quantity -
        line.invoiced -
        line.cancelled -
        lines
          .filter((selected) => selected.sourceSalesOrderLineId === line.id)
          .reduce((sum, selected) => sum + Number(selected.qty), 0) >
      0,
  );
  // A named past allocation requires the actual linked invoice and advance
  // usage, not a label inferred from the current invoice or quoted amount.
  const prior = source.advanceUsage[0];
  const priorAllocation =
    prior &&
    typeof prior.reference === "string" &&
    prior.reference.trim() &&
    source.invoices.some(
      (invoice) =>
        invoice.visitId === prior.visitId &&
        invoice.reference === prior.reference,
    ) &&
    new Set(source.advanceUsage.map((usage) => usage.id)).size ===
      source.advanceUsage.length &&
    source.advanceUsage.every(
      (usage) =>
        usage.visitId === prior.visitId &&
        usage.reference === prior.reference &&
        usage.amount > 0 &&
        Number.isFinite(usage.amount) &&
        Math.abs(usage.amount * 100 - Math.round(usage.amount * 100)) < 1e-6 &&
        source.advances.some(
          (advance) =>
            advance.id === usage.advanceId &&
            source.advanceUsage
              .filter((row) => row.advanceId === advance.id)
              .reduce((sum, row) => sum + row.amount, 0) <=
              advance.amount - advance.remaining + 0.001,
        ),
    )
      ? {
          reference: prior.reference,
          amount: source.advanceUsage.reduce(
            (sum, usage) => sum + usage.amount,
            0,
          ),
        }
      : null;
  const kind = priorCount
    ? "remaining"
    : count === open
      ? "combined"
      : "partial";
  const groups = (["ready", "custom"] as const).flatMap((key) => {
    const selected = lines.filter(
      (line) =>
        order.lines.find((row) => row.id === line.sourceSalesOrderLineId)
          ?.kind === key,
    );
    if (!selected.length) return [];
    const quantity = selected.reduce((sum, line) => sum + Number(line.qty), 0);
    const references = [
      ...new Set(
        (source.overview?.plans || [])
          .filter((plan) =>
            selected.some(
              (line) => line.sourceSalesOrderLineId === plan.lineId,
            ),
          )
          .map((plan) => plan.reference)
          .filter((ref): ref is string => Boolean(ref)),
      ),
    ];
    const barcodes = [
      ...new Set(
        selected
          .map((line) => String(line.stockBarcode || line.code || ""))
          .filter(Boolean),
      ),
    ];
    const names = [
      ...new Map(
        selected.map((line) => [
          line.sourceSalesOrderLineId,
          {
            name: line.name,
            qty: selected
              .filter(
                (row) =>
                  row.sourceSalesOrderLineId === line.sourceSalesOrderLineId,
              )
              .reduce((sum, row) => sum + Number(row.qty), 0),
          },
        ]),
      ).values(),
    ];
    return [
      {
        key,
        quantity,
        amount:
          selected.reduce(
            (sum, line) =>
              sum + Math.round(Number(line.qty) * Number(line.rate) * 100),
            0,
          ) / 100,
        title:
          key === "ready"
            ? `${quantity} ready-made pieces`
            : `${quantity} ${kind === "remaining" ? "finished custom" : "custom"} pieces`,
        description:
          key === "ready" && kind === "combined"
            ? names.map((row) => `${row.qty} ${row.name}`).join(" + ")
            : [...references, ...barcodes].join(" · "),
      },
    ];
  });
  return {
    kind,
    selectionLabel:
      kind === "partial" && groups.every((group) => group.key === "ready")
        ? "ready"
        : kind === "remaining" &&
            groups.every((group) => group.key === "custom")
          ? "custom"
          : "selected",
    groups,
    count,
    remaining: Math.max(0, open - count),
    remainingCustom:
      remainingLines.length > 0 &&
      remainingLines.every((line) => line.kind === "custom"),
    priorAllocation,
    originalAdvance: source.advances.reduce((sum, row) => sum + row.amount, 0),
    alreadyApplied: source.advanceUsage.reduce(
      (sum, row) => sum + row.amount,
      0,
    ),
    priorReferences: [
      ...new Set(
        source.advanceUsage.map((row) => row.reference).filter(Boolean),
      ),
    ],
    available: source.advances.reduce((sum, row) => sum + row.remaining, 0),
    applied: (visit.advanceAllocations || []).reduce(
      (sum, row) => sum + row.amount,
      0,
    ),
  };
}
