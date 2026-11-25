"use client";
import type { ReactNode } from "react";
import Link from "next/link";
import type { SalesOrderFulfilmentState } from "@/lib/threadflo/sales-fulfilment";
import {
  fulfilmentOverview,
  fulfilmentQuantityText,
} from "@/lib/threadflo/sales-fulfilment-overview";
import { ActionLink, Button, TaskHeader, money } from "../ui";
const date = (s: string) =>
  new Date(`${s}T12:00:00Z`).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
/** Canonical F overview. All stages use one source-derived projection, not
 * separate design-review pages or an open-quantity-as-ordered shortcut. */
export function OrderFulfilmentSummary({
  state,
  id,
  busy,
  pending,
  error,
  retry,
  recovery,
  preference,
  choose,
}: {
  state: SalesOrderFulfilmentState | null;
  id: string;
  busy: boolean;
  pending: boolean;
  error: string;
  retry: () => void;
  recovery: ReactNode;
  preference: () => void;
  choose: (purpose: "reserve" | "invoice") => void;
}) {
  const v = state ? fulfilmentOverview(state) : null,
    order = state?.order,
    locked = busy || pending || Boolean(state?.reservationReviewRequired),
    hasSource = state?.sourceProjectionVersion === 1,
    awaiting = v?.awaiting || 0,
    references = state
      ? [...new Set(state.invoices.map((i) => i.reference))].join(" · ")
      : "",
    planReferences = state
      ? [
          ...new Set(
            (state.overview?.plans || [])
              .map((p) => p.reference)
              .filter(Boolean),
          ),
        ].join(" · ")
      : "",
    remainingAdvance =
      state?.advances.reduce((n, a) => n + Number(a.remaining), 0) || 0,
    appliedAdvance =
      state?.advanceUsage.reduce((n, a) => n + Number(a.amount), 0) || 0,
    final = v?.status === "Complete",
    node = final
      ? state?.preference === "together"
        ? "2470:8983"
        : "2470:9515"
      : v?.status === "Fully invoiced"
        ? v.handed
          ? "2470:9439"
          : "2470:8907"
        : v?.status === "Partially invoiced"
          ? "2470:9173"
          : v?.status === "Partially handed over"
            ? "2470:9249"
            : v?.status.startsWith("Last ")
              ? "2470:9287"
              : v?.status === "All ready"
                ? "2470:8755"
                : v?.held && state?.preference === "partial"
                  ? "2471:9936"
                  : v?.held
                    ? v.planned
                      ? "2470:8717"
                      : "2470:8679"
                    : state?.preference === "partial"
                      ? "2470:9021"
                      : "2470:8512";
  let note = "Ready pieces are not reserved yet.",
    detail =
      v?.unplanned === null
        ? "Production planning has not been verified."
        : `Only ${v?.unplanned || 0} custom pieces need Production; no work has been planned.`,
    footer = `${order?.reference} · ${v?.ready || 0} ready · ${awaiting} awaiting work`,
    footnote = "Holding stock requires an explicit reservation.";
  if (v && state && order) {
    if (final) {
      note =
        state.preference === "together"
          ? `Delivered together · ${v.handed} / ${v.ordered} pieces.`
          : `All ${v.handed} pieces delivered${state.handoverCount ? ` in ${state.handoverCount} handovers` : ""}.`;
      detail = `${references} retained.`;
      footer =
        state.preference === "together"
          ? `${order.reference} · Fulfilled and handed over`
          : `${order.reference} · All ${v.handed} handed over`;
      footnote =
        state.preference === "together"
          ? "No unfulfilled or undelivered pieces."
          : "Original SO stays traceable to its invoices.";
    } else if (v.handoverPending) {
      note = `${references} issued for ${v.invoiced} pieces.`;
      detail = v.handed
        ? `Advance ${money(appliedAdvance)} allocated once across linked invoices.`
        : appliedAdvance
          ? `Advance ${money(appliedAdvance)} applied; ${money(remainingAdvance)} remains for later.`
          : "Physical handover has not been recorded yet.";
      footer = v.remaining
        ? `${order.reference} · ${v.invoiced} invoiced · ${v.remaining} still open`
        : `${order.reference} · ${v.handoverPending} pieces awaiting handover`;
      footnote = "Invoice issuance is not proof of handover.";
    } else if (v.invoiced && v.ready) {
      note = `${v.ready} custom pieces received from Production.`;
      detail = "Only the uninvoiced pieces are eligible next.";
      footer = `${order.reference} · ${v.ready} pieces ready to invoice`;
      footnote = "Earlier invoices and already applied advance stay unchanged.";
    } else if (v.handed) {
      note = `${v.handed} pieces delivered; ${v.remaining} custom pieces remain.`;
      detail = `Plan manufacturing separately for the ${v.unplanned || 0} still due.`;
      footer = `${order.reference} · ${v.remaining} pieces still outstanding`;
      footnote = "Handover and invoicing are separate records.";
    } else if (v.ready >= v.remaining && v.remaining) {
      note = `All ${v.ordered} pieces are now physically ready.`;
      detail = `${v.groups.filter((g) => g.key === "make").reduce((n, g) => n + g.count, 0)} new finished pieces received through Production.`;
      footer = `${order.reference} · ${v.ready} ready for one invoice`;
      footnote = "No invoice or handover has been recorded yet.";
    } else if (v.held && state.preference === "partial") {
      note = `${v.held} ready pieces remain reserved.`;
      detail = "Invoice those exact pieces or release them explicitly.";
      footer = `${order.reference} · ${v.held} held · partial allowed`;
      footnote = "Reservations persist until fulfilled or explicitly released.";
    } else if (v.planned) {
      note = `${planReferences || "Production"} planned for ${v.planned} custom pieces.`;
      detail = "Production work has not been received yet.";
      footer = `${order.reference} · ${v.held} held · ${awaiting} in production`;
      footnote = "Planning and dispatch do not create finished stock.";
    } else if (v.held) {
      note = `${v.held} exact pieces held for this customer.`;
      detail = `${v.unplanned || 0} custom pieces still need planning. Nothing invoiced.`;
      footer = `${order.reference} · ${v.held} held · ${awaiting} not ready`;
      footnote = "Reservation affects availability, not sold stock.";
    } else if (state.preference === "partial") {
      note = `${v.ready} ready pieces may be invoiced now.`;
      detail = "Only physically received and uninvoiced pieces are eligible.";
      footnote = "Uninvoiced quantities remain on this Sales Order.";
    }
    if (!v.pieceOnly) {
      note = "Original quantities and units retained.";
      detail = `${v.orderedLabel} ordered · ${v.cumulativeReadyLabel} physically ready or already invoiced.`;
      footer = `${order.reference} · ${v.remainingLabel} uninvoiced`;
    }
    if (order.status === "cancelled") {
      note = "Uninvoiced quantities cancelled.";
      detail = "Original invoices, payments and handovers remain unchanged.";
      footer = `${order.reference} · Cancelled`;
      footnote = "Original linked records retained.";
    }
  }
  return (
    <>
      <TaskHeader
        title="Order fulfillment"
        backIcon="invoice-wholesale"
        back={`/sales/orders?id=${id}`}
        disabled={locked}
      />
      <div className="sales-v2-fulfilment-scroll">
        {error ? (
          <div role="alert" className="sales-v2-warning">
            {error}
            {!state ? (
              <Button disabled={busy} onClick={retry}>
                Retry
              </Button>
            ) : null}
          </div>
        ) : null}
        {recovery}
        {!state && !error ? <p role="status">Opening fulfillment…</p> : null}
        {state && order && v ? (
          <>
            <div className="sales-v2-order-context">
              <div>
                <h2>{order.reference}</h2>
                <span>{v.status}</span>
              </div>
              <small>
                {order.customer.name}
                {order.customer.phone
                  ? ` · •••• ${order.customer.phone.slice(-4)}`
                  : ""}
              </small>
              <small>
                {order.neededBy
                  ? `Needed by ${date(order.neededBy)}`
                  : "No needed-by date"}
              </small>
            </div>
            <div
              className={`sales-v2-order-metrics ${v.pieceOnly ? "" : "sales-v2-order-metrics-units"}`}
            >
              <div>
                <strong>{v.pieceOnly ? v.ordered : v.orderedLabel}</strong>
                <small>Ordered</small>
              </div>
              <div>
                <strong>
                  {v.pieceOnly
                    ? `${v.cumulativeReady}${state.hasMore ? "+" : ""}`
                    : v.cumulativeReadyLabel}
                </strong>
                <small>Ready now</small>
              </div>
              <div>
                <strong>{v.pieceOnly ? awaiting : v.awaitingLabel}</strong>
                <small>
                  {order.lines.some(
                    (l) => l.kind === "custom" && l.fulfilment !== "Make",
                  )
                    ? "Awaiting items"
                    : "To make"}
                </small>
              </div>
            </div>
            <button
              type="button"
              className="sales-v2-delivery-preference"
              disabled={locked || !v.remaining || order.status !== "open"}
              onClick={preference}
            >
              <small>DELIVERY PREFERENCE</small>
              <strong>
                {state.preference === "together"
                  ? "Deliver together"
                  : "Allow partial delivery"}
              </strong>
              <span>Change ›</span>
            </button>
            <div className="sales-v2-fulfilment-title">
              <h2>Fulfilment</h2>
              <small>{v.orderedLabel}</small>
            </div>
            <div className="sales-v2-fulfilment-items">
              {v.groups.map((g) => (
                <div
                  className="sales-v2-fulfilment-line"
                  key={g.key}
                  data-figma-component="2470:8505"
                >
                  <span>{g.unit ? g.quantity : "—"}</span>
                  <strong>{g.title}</strong>
                  <b>{money(g.amount)}</b>
                  <p>
                    {g.lines.length === 1
                      ? `${g.lines[0].name} · ${fulfilmentQuantityText(g.lines)}`
                      : g.lines
                          .map((l) => `${l.name} ×${l.quantity}`)
                          .join(" · ")}
                  </p>
                  <small>{g.detail}</small>
                  {g.lines[0].fulfilment === "Source" && g.pending ? (
                    <Link
                      className="sales-v2-text"
                      href={`${v.base}&view=source&line=${g.lines[0].id}`}
                    >
                      Match received item ›
                    </Link>
                  ) : null}
                </div>
              ))}
            </div>
            <aside className="sales-v2-fulfilment-notice">
              <strong>{note}</strong>
              <small>{detail}</small>
            </aside>
            {!hasSource ? (
              <p className="sales-v2-warning" role="alert">
                Original fulfilment sources require the database update before
                another stock operation.
              </p>
            ) : null}
            {state.reservationReviewRequired ? (
              <p className="sales-v2-warning" role="alert">
                An older reservation has an unverified remaining stock balance.
                An authorised inventory review is required before changing this
                order. Original invoices and stock are retained.
              </p>
            ) : null}
            {state.hasMore ? (
              <p role="status">
                This is a bounded stock preview.{" "}
                {state.piecePagingVersion === 1
                  ? "Open selection to load more eligible stock records or scan an exact barcode."
                  : "The stock-paging update is required before confirming quantities."}
              </p>
            ) : null}
          </>
        ) : null}
      </div>
      {state && order && v ? (
        <footer className="sales-v2-fulfilment-footer sales-v2-overview-footer">
          <strong>{footer}</strong>
          {v.action.kind === "link" && v.action.href && !locked ? (
            <ActionLink variant="primary" href={v.action.href}>
              {v.action.label}
            </ActionLink>
          ) : (
            <Button
              variant="primary"
              disabled={
                locked ||
                !hasSource ||
                (state.hasMore && state.piecePagingVersion !== 1) ||
                v.action.disabled
              }
              onClick={() => v.action.kind !== "link" && choose(v.action.kind)}
            >
              {v.action.label}
            </Button>
          )}
          <small>{footnote}</small>
        </footer>
      ) : null}
    </>
  );
}
