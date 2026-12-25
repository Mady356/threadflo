"use client";
import { shortRefs } from "@/lib/threadflo/short-reference";
import { useEffect, useState, type ReactNode } from "react";
import {
  loadOrderInvoicePage,
  type OrderInvoicePage,
} from "@/lib/threadflo/sales-order-invoices";

import type { SalesOrderFulfilmentState } from "@/lib/threadflo/sales-fulfilment";
import {
  fulfilmentOverview,
  fulfilmentQuantityText,
} from "@/lib/threadflo/sales-fulfilment-overview";
import {
  ActionLink,
  Button,
  DirectoryRecord,
  RecordIdentity,
  TaskHeader,
  money,
} from "../ui";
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
    combinedComplete = Boolean(final && state?.preference === "together");
  const [invoicePage, setInvoicePage] = useState<OrderInvoicePage | null>(null);
  const entity = order?.entity;
  const hasInvoices = Boolean(state?.invoices.length);
  useEffect(() => {
    setInvoicePage(null);
    if (!entity || !hasInvoices) return;
    const abort = new AbortController();
    void loadOrderInvoicePage(entity, id, 0, abort.signal)
      .then((page) => {
        if (!abort.signal.aborted) setInvoicePage(page);
      })
      .catch(() => {
        // Original document links stay available if the separate totals read fails.
      });
    return () => abort.abort();
  }, [entity, id, hasInvoices, state?.revision]);
  const invoices = new Map<string, { reference: string; quantity: number }>();
  for (const line of state?.invoices || []) {
    const existing = invoices.get(line.visitId);
    invoices.set(line.visitId, {
      reference: line.reference,
      quantity: (existing?.quantity || 0) + line.quantity,
    });
  }
  const links = Array.from(invoices, ([visitId, invoice]) => {
    const issued =
      invoicePage?.order.id === id && invoicePage.order.entity === entity
        ? invoicePage.invoices.find(
            (i) => i.id === visitId && i.reference === invoice.reference,
          )
        : undefined;
    const description =
      state?.preference === "together" && invoices.size === 1
        ? "Combined invoice"
        : "";
    return (
      <DirectoryRecord
        key={visitId}
        name={invoice.reference}
        detail={
          v?.pieceOnly
            ? [description, invoice.quantity + (description ? " pcs" : invoice.quantity === 1 ? " piece" : " pieces")].filter(Boolean).join(" · ")
            : description || "Invoice"
        }
        value={issued ? money(issued.invoiceTotal) : undefined}
        href={`/sales?visit=${visitId}&fromOrder=${id}`}
      />
    );
  });
  const readyForNextInvoice = Boolean(
    v &&
    v.invoiced &&
    v.remaining &&
    v.ready >= v.remaining &&
    !v.handoverPending,
  );
  const showContext = Boolean(
    v &&
    ((state?.preference === "together" && !v.invoiced) ||
      (state?.preference === "partial" &&
        v.handed &&
        !readyForNextInvoice &&
        !v.handoverPending)),
  );
  const showPreference = Boolean(
    v && (!v.invoiced || showContext || combinedComplete),
  );
  const showAdvance = Boolean(
    v && (v.remaining || (final && !combinedComplete)),
  );
  const preferenceText =
    state?.preference === "together"
      ? "Deliver together"
      : "Allow partial delivery";
  const advanceLink = v && (
    <DirectoryRecord
      name={readyForNextInvoice ? "Advance remaining" : "Order advance"}
      detail="See what was collected and used"
      value={
        remainingAdvance
          ? money(remainingAdvance) + (readyForNextInvoice ? "" : " available")
          : undefined
      }
      href={v.base + "&view=advance"}
    />
  );
  let note = "Ready pieces are not held yet.",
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
          ? `${shortRefs(order.reference)} · Fulfilled and handed over`
          : `${shortRefs(order.reference)} · All ${v.handed} handed over`;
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
        ? `${shortRefs(order.reference)} · ${v.invoiced} invoiced · ${v.remaining} still open`
        : `${shortRefs(order.reference)} · ${v.handoverPending} pieces awaiting handover`;
      footnote = "Invoice issuance is not proof of handover.";
    } else if (v.invoiced && v.ready) {
      note = `${v.ready} custom pieces received from Production.`;
      detail = "Only pieces not yet invoiced can go on the next invoice.";
      footer = `${shortRefs(order.reference)} · ${v.ready} pieces ready to invoice`;
      footnote = "Earlier invoices and already applied advance stay unchanged.";
    } else if (v.handed) {
      note = `${v.handed} pieces delivered; ${v.remaining} custom pieces remain.`;
      detail = `Plan manufacturing separately for the ${v.unplanned || 0} still due.`;
      footer = `${shortRefs(order.reference)} · ${v.remaining} pieces still outstanding`;
      footnote = "Handover and invoicing are separate records.";
    } else if (v.ready >= v.remaining && v.remaining) {
      note = `All ${v.ordered} pieces are now physically ready.`;
      detail = `${v.groups.filter((g) => g.key === "make").reduce((n, g) => n + g.count, 0)} new finished pieces received through Production.`;
      footer = `${shortRefs(order.reference)} · ${v.ready} ready for one invoice`;
      footnote = "No invoice or handover has been recorded yet.";
    } else if (v.held && state.preference === "partial") {
      note = `${v.held} ready pieces remain reserved.`;
      detail = "Invoice those exact pieces or release them explicitly.";
      footer = `${shortRefs(order.reference)} · ${v.held} held · partial allowed`;
      footnote = "Reservations persist until fulfilled or explicitly released.";
    } else if (v.planned) {
      note = `${planReferences || "Production"} planned for ${v.planned} custom pieces.`;
      detail = "Production work has not been received yet.";
      footer = `${shortRefs(order.reference)} · ${v.held} held · ${awaiting} in production`;
      footnote = "Planning and dispatch do not create finished stock.";
    } else if (v.held) {
      note = `${v.held} exact pieces held for this customer.`;
      detail = `${v.unplanned || 0} custom pieces still need planning. Nothing invoiced.`;
      footer = `${shortRefs(order.reference)} · ${v.held} held · ${awaiting} not ready`;
      footnote = "Reservation affects availability, not sold stock.";
    } else if (state.preference === "partial") {
      note = `${v.ready} ready pieces may be invoiced now.`;
      detail = "Only pieces that have arrived and are not yet invoiced can be chosen.";
      footnote = "Uninvoiced quantities remain on this Sales Order.";
    }
    if (!v.pieceOnly) {
      note = "Original quantities and units retained.";
      detail = `${v.orderedLabel} ordered · ${v.cumulativeReadyLabel} physically ready or already invoiced.`;
      footer = `${shortRefs(order.reference)} · ${v.remainingLabel} uninvoiced`;
    }
    if (order.status === "cancelled") {
      note = "Uninvoiced quantities cancelled.";
      detail = "Original invoices, payments and handovers remain unchanged.";
      footer = `${shortRefs(order.reference)} · Cancelled`;
      footnote = "Original linked records retained.";
    }
  }
  return (
    <>
      <TaskHeader
        title="Sales Order"
        context={
          order
            ? [order.reference, order.customer.name].filter(Boolean).join(" · ")
            : undefined
        }
        backIcon="invoice-wholesale"
        back="/sales/orders"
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
        {!state && !error ? <p role="status">Opening the Sales Order…</p> : null}
        {state && order && v ? (
          <>
            <div
              className="sales-v2-order-context order-fulfilment-status"
              data-attention={v.status === "Invoiced · waiting for collection" || undefined}
            >
              <span>{v.status}</span>
              {v.pieceOnly &&
                (final || v.status === "Invoiced · waiting for collection") &&
                v.handed !== null &&
                ` · ${v.handed} handed over`}
            </div>
            {order.neededBy && showContext && (
              <div className="order-fulfilment-fact">
                <span>Needed by</span>
                <strong>{date(order.neededBy)}</strong>
              </div>
            )}
            {combinedComplete ? (
              <div className="order-fulfilment-fact">
                <span>Delivery preference</span>
                <strong>{preferenceText}</strong>
              </div>
            ) : (
              showPreference && (
                <button
                  type="button"
                  className="tf-directory-row sales-v2-delivery-preference"
                  aria-label={`Delivery preference: ${state.preference === "together" ? "Deliver together" : "Allow partial delivery"}`}
                  disabled={locked || !v.remaining || order.status !== "open"}
                  onClick={preference}
                >
                  <RecordIdentity
                    name="Delivery preference"
                    detail={preferenceText}
                  />
                  {v.remaining > 0 && <span aria-hidden="true">›</span>}
                </button>
              )
            )}
            {!combinedComplete && (
              <>
                {showContext && (
                  <h2 className="order-fulfilment-heading">
                    Items · {v.orderedLabel.replace(/ pieces?$/, " pcs")}
                  </h2>
                )}
                <div className="sales-v2-fulfilment-items">
                  {v.groups.map((group) => (
                    <details className="order-fulfilment-group" key={group.key}>
                      <summary className="tf-directory-row sales-v2-fulfilment-line">
                        <RecordIdentity
                          name={
                            group.lines.length === 1 && group.key === "make"
                              ? group.lines[0].name
                              : group.title
                          }
                          detail={group.detail}
                        />
                        <span className="tf-directory-value">
                          {money(group.amount)}
                        </span>
                        <span aria-hidden="true">›</span>
                      </summary>
                      {group.lines.map((line) => (
                        <div key={line.id} className="order-fulfilment-fact">
                          <span>{line.name}</span>
                          <strong>{fulfilmentQuantityText([line])}</strong>
                        </div>
                      ))}
                      {group.lines[0].fulfilment === "Source" &&
                        group.pending > 0 && (
                          <DirectoryRecord
                            name="Item received"
                            detail="When it arrives, choose it here."
                            href={
                              v.base + "&view=source&line=" + group.lines[0].id
                            }
                          />
                        )}
                    </details>
                  ))}
                </div>
              </>
            )}
            <div className="order-fulfilment-fact">
              <span>Order total</span>
              <strong>{money(v.groups.reduce((sum, group) => sum + group.amount, 0))}</strong>
            </div>
            {!readyForNextInvoice && links}
            {combinedComplete ? (
              <>
                <div className="order-fulfilment-fact">
                  <span>Handed over</span>
                  <strong>
                    {v.pieceOnly ? v.handed + " of " + v.ordered : v.status}
                  </strong>
                </div>
                <div className="order-fulfilment-fact">
                  <span>Still to deliver</span>
                  <strong>{v.remainingLabel}</strong>
                </div>
              </>
            ) : (
              showAdvance && advanceLink
            )}
            {order.status === "open" && Number(v.unplanned) > 0 && v.action.href !== v.planHref && (
              <DirectoryRecord
                name="Create Production Order"
                label="Create Production Order"
                detail={`${v.unplanned} to make · not planned yet`}
                href={v.planHref}
              />
            )}
            {v.planIds.length > 0 && v.action.href !== v.linkedPlanHref && (
              <DirectoryRecord
                name="Open Production Order"
                label="Open Production Order"
                detail={v.planIds.length === 1 ? "See the work for this order" : `${v.planIds.length} Production Orders`}
                href={v.linkedPlanHref}
              />
            )}
            {order.status === "open" && v.remaining > 0 && (
              <DirectoryRecord
                name="Change or cancel"
                detail="Change instructions or cancel items"
                href={`/sales/orders?id=${id}&actions=1`}
              />
            )}
            <details className="order-fulfilment-extra">
              <summary>More details</summary>
              {order.customer.phone && (
                <p>Customer phone · •••• {order.customer.phone.slice(-4)}</p>
              )}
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
                  <small>Ready or invoiced</small>
                </div>
                <div>
                  <strong>{v.pieceOnly ? awaiting : v.awaitingLabel}</strong>
                  <small>Awaiting items</small>
                </div>
              </div>
              <aside className="sales-v2-fulfilment-notice">
                <strong>{note}</strong>
                <small>{detail}</small>
              </aside>
              <p>{footer}</p>
              <p>{footnote}</p>
              {!showAdvance && advanceLink}
              {readyForNextInvoice && links}
              {combinedComplete && v.action.href && (
                <DirectoryRecord
                  name={v.action.label}
                  detail="Invoices and handovers"
                  href={v.action.href}
                />
              )}
              {!showPreference && !final && (
                <button
                  type="button"
                  onClick={preference}
                  disabled={locked || !v.remaining || order.status !== "open"}
                >
                  Delivery preference ·{" "}
                  {state.preference === "together"
                    ? "Deliver together"
                    : "Allow partial delivery"}
                </button>
              )}
            </details>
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
                  ? "Open the piece list to load more, or scan a barcode."
                  : "The stock-paging update is required before confirming quantities."}
              </p>
            ) : null}
          </>
        ) : null}
      </div>
      {state && order && v ? (
        <footer className="sales-v2-fulfilment-footer sales-v2-overview-footer">
          {combinedComplete ? (
            <ActionLink variant="primary" href="/sales/orders">
              Done
            </ActionLink>
          ) : v.action.kind === "link" && v.action.href && !locked ? (
            <ActionLink variant="primary" href={v.action.href}>
              {final ? "View linked invoices" : v.action.label}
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
          {!combinedComplete && (
            <ActionLink variant="secondary" href="/sales/orders">
              Done
            </ActionLink>
          )}
        </footer>
      ) : null}
    </>
  );
}
