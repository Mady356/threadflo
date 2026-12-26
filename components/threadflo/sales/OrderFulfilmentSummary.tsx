"use client";
import { shortRefs } from "@/lib/threadflo/short-reference";
import { Fragment, useEffect, useState, type ReactNode } from "react";
import {
  loadOrderInvoicePage,
  type OrderInvoicePage,
} from "@/lib/threadflo/sales-order-invoices";

import type { SalesOrderFulfilmentState } from "@/lib/threadflo/sales-fulfilment";
import {
  fulfilmentOverview,
  fulfilmentQuantityText,
} from "@/lib/threadflo/sales-fulfilment-overview";
import { OrderLineRequest } from "./OrderLineRequest";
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
    remainingAdvance =
      state?.advances.reduce((n, a) => n + Number(a.remaining), 0) || 0,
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
  const ordinals = ["First", "Second", "Third", "Fourth", "Fifth"];
  const links = Array.from(invoices, ([visitId, invoice], index) => {
    const issued =
      invoicePage?.order.id === id && invoicePage.order.entity === entity
        ? invoicePage.invoices.find(
            (i) => i.id === visitId && i.reference === invoice.reference,
          )
        : undefined;
    const description =
      state?.preference === "together" && invoices.size === 1
        ? "Combined invoice"
        : final && invoices.size > 1 && ordinals[index]
          ? ordinals[index] + " invoice"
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
  // Nothing left to do on this page (complete, or nothing ready and nothing to plan): one Done button.
  const onlyDone = combinedComplete || v?.action.href === "/sales/orders";
  const preferenceText =
    state?.preference === "together"
      ? "Deliver together"
      : "Allow partial delivery";
  const advanceLink = v && (
    <DirectoryRecord
      name="Order advance"
      detail="See what was collected and used"
      value={remainingAdvance ? money(remainingAdvance) + " available" : undefined}
      href={v.base + "&view=advance"}
    />
  );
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
                v.handed !== null &&
                (final || (v.status === "Invoiced · waiting for collection" && v.handed > 0)) &&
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
                        <Fragment key={line.id}>
                          <div className="order-fulfilment-fact">
                            <span>{line.name}</span>
                            <strong>{fulfilmentQuantityText([line])}</strong>
                          </div>
                          <OrderLineRequest order={order} line={line} />
                        </Fragment>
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
            {links}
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
                  <strong>{v.pieceOnly ? v.remaining : v.remainingLabel}</strong>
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
          {onlyDone ? (
            <ActionLink variant="primary" href="/sales/orders">
              Done
            </ActionLink>
          ) : v.action.kind === "link" && v.action.href && !locked ? (
            <ActionLink variant="primary" href={v.action.href}>
              {final ? "View invoices" : v.action.label}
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
          {!onlyDone && (
            <ActionLink variant="secondary" href="/sales/orders">
              Done
            </ActionLink>
          )}
        </footer>
      ) : null}
    </>
  );
}
