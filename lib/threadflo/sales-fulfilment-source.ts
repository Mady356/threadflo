import { validateSalesOrder } from "./sales-order";
import type { SalesOrderFulfilmentState } from "./sales-fulfilment";
import { validSourceMatches } from "./sales-source-match";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const amount = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v) && v >= 0;
export function readFulfilmentSource(
  value: unknown,
  orderId: string,
  entity: string,
): SalesOrderFulfilmentState {
  try {
    const s = value as SalesOrderFulfilmentState;
    validateSalesOrder(s.order);
    if (
      s.version !== 1 ||
      (s.piecePagingVersion !== undefined && s.piecePagingVersion !== 1) ||
      (s.reservationBalanceVersion !== undefined &&
        ![1, 2].includes(s.reservationBalanceVersion)) ||
      s.order.id !== orderId ||
      s.order.entity !== entity ||
      !["open", "cancelled", "completed"].includes(s.order.status) ||
      typeof s.order.customer.name !== "string" ||
      typeof s.order.customer.phone !== "string" ||
      !Number.isInteger(s.revision) ||
      s.revision < 0 ||
      !["together", "partial"].includes(s.preference) ||
      typeof s.hasMore !== "boolean" ||
      (s.reservationReviewRequired !== undefined &&
        typeof s.reservationReviewRequired !== "boolean") ||
      s.order.lines.some(
        (l) =>
          !amount(l.invoiced) ||
          !amount(l.cancelled) ||
          l.invoiced + l.cancelled > l.quantity + 0.001,
      ) ||
      !Array.isArray(s.pieces) ||
      s.pieces.length > 201 ||
      !Array.isArray(s.invoices) ||
      !Array.isArray(s.reservations) ||
      !Array.isArray(s.advances) ||
      !Array.isArray(s.advanceUsage)
    )
      throw Error();
    if (
      s.sourceMatches !== undefined &&
      !validSourceMatches(s.sourceMatches, s.order)
    )
      throw Error();
    if (
      new Set(s.pieces.map((p) => p.id)).size !== s.pieces.length ||
      s.pieces.some(
        (p) =>
          !p ||
          !uuid.test(p.id) ||
          !uuid.test(p.product_id) ||
          !uuid.test(p.location_id) ||
          !amount(p.quantity) ||
          !p.quantity ||
          !Number.isInteger(p.revision) ||
          p.revision < 0 ||
          typeof p.name !== "string" ||
          typeof p.code !== "string" ||
          typeof p.colour !== "string" ||
          (p.unit !== undefined &&
            p.unit !== null &&
            typeof p.unit !== "string") ||
          (p.serialized !== undefined && typeof p.serialized !== "boolean") ||
          (p.barcode !== null && typeof p.barcode !== "string") ||
          (p.allocated_line !== null &&
            !s.order.lines.some((l) => l.id === p.allocated_line)) ||
          (p.retailPreset !== null &&
            p.retailPreset !== undefined &&
            !amount(p.retailPreset)),
      )
    )
      throw Error();
    if (
      s.invoices.some(
        (i) =>
          !i ||
          !uuid.test(i.visitId) ||
          !s.order.lines.some((l) => l.id === i.lineId) ||
          !amount(i.quantity) ||
          !i.quantity ||
          typeof i.reference !== "string" ||
          (s.sourceProjectionVersion === 1 &&
            (!uuid.test(i.invoiceLineId || "") ||
              !amount(i.handed) ||
              !amount(i.returned) ||
              Number(i.handed) > i.quantity ||
              Number(i.returned) > Number(i.handed))),
      )
    )
      throw Error();
    if (
      s.reservations.some(
        (r) =>
          !r ||
          !uuid.test(r.stock_id) ||
          !s.order.lines.some((l) => l.id === r.line_id) ||
          !amount(r.quantity) ||
          !r.quantity,
      ) ||
      s.advances.some(
        (a) =>
          !a ||
          !uuid.test(a.id) ||
          !amount(a.amount) ||
          !amount(a.remaining) ||
          a.remaining > a.amount,
      ) ||
      s.advanceUsage.some(
        (a) =>
          !a ||
          !uuid.test(a.id) ||
          !uuid.test(a.visitId) ||
          !uuid.test(a.advanceId) ||
          !amount(a.amount),
      )
    )
      throw Error();
    if (
      s.overview &&
      (!Array.isArray(s.overview.plans) ||
        s.overview.plans.some(
          (p) =>
            !p ||
            !s.order.lines.some((l) => l.id === p.lineId) ||
            !amount(p.quantity) ||
            !p.quantity ||
            (p.productionOrderId !== undefined &&
              !uuid.test(p.productionOrderId)) ||
            (p.reference !== undefined && typeof p.reference !== "string") ||
            (p.issued !== undefined && typeof p.issued !== "boolean"),
        ) ||
        (s.overview.workState?.unplanned !== undefined &&
          !amount(s.overview.workState.unplanned)))
    )
      throw Error();
    if (
      s.handoverCount !== undefined &&
      (!Number.isInteger(s.handoverCount) || s.handoverCount < 0)
    )
      throw Error();
    return { ...s, pieces: s.pieces.slice(0, 200) };
  } catch {
    throw Error(
      "Original fulfilment records could not be verified. Nothing new was submitted.",
    );
  }
}
