"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ActionLink, Button, TaskHeader, money } from "../ui";
import {
  appendOrderInvoicePage,
  readOrderInvoicePage,
  type OrderInvoicePage,
} from "@/lib/threadflo/sales-order-invoices";
import { fulfilmentQuantityText } from "@/lib/threadflo/sales-fulfilment-overview";

/** Native I31 reads immutable issued sources. Payment methods are actual
 * receipts, not a Cash default or new money from applying a previous advance. */
export function OrderInvoiceProgress({
  entity,
  id,
}: {
  entity: string;
  id: string;
}) {
  const [data, setData] = useState<OrderInvoicePage | null>(null),
    [offset, setOffset] = useState(0),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(""),
    [attempt, setAttempt] = useState(0);
  const current = useRef<OrderInvoicePage | null>(null);
  useEffect(() => {
    if (!entity || !id) return;
    const abort = new AbortController();
    setLoading(true);
    setError("");
    void (async () => {
      try {
        const response = await fetch(
            `/api/sales/fulfilment?${new URLSearchParams({ entity, order: id, view: "progress", offset: String(offset) })}`,
            { signal: abort.signal, cache: "no-store" },
          ),
          body = await response.json();
        if (!response.ok)
          throw Error(body.error || "Could not load original linked invoices.");
        const page = readOrderInvoicePage(body, id, entity, offset);
        const next =
          offset && current.current
            ? appendOrderInvoicePage(current.current, page)
            : page;
        if (!abort.signal.aborted) {
          current.current = next;
          setData(next);
        }
      } catch (reason) {
        if (!abort.signal.aborted)
          setError(
            reason instanceof Error
              ? reason.message
              : "Linked invoices unavailable.",
          );
      } finally {
        if (!abort.signal.aborted) setLoading(false);
      }
    })();
    return () => abort.abort();
  }, [entity, id, offset, attempt]);
  const destination = `/sales/orders/fulfilment?id=${id}&entity=${entity}`,
    pending = data ? Math.max(0, data.quantity - data.handed) : 0,
    units = data
      ? [
          ...new Set(
            data.order.lines.map((l) =>
              ["pc", "pcs", "piece", "pieces"].includes(l.unit.toLowerCase())
                ? "pieces"
                : l.unit,
            ),
          ),
        ]
      : [],
    pieceOnly = units.length === 1 && units[0] === "pieces";
  return (
    <section
      className="sales-v2-fulfilment sales-v2-order-invoices"
      data-figma-node="2475:10236"
    >
      <TaskHeader
        title="Order invoices"
        backIcon="invoice-wholesale"
        back={destination}
      />
      <div className="sales-v2-order-invoices-scroll">
        {error ? (
          <div role="alert">
            {error}
            <Button
              variant="navigation"
              disabled={loading}
              onClick={() => {
                current.current = null;
                setData(null);
                setOffset(0);
                setAttempt((n) => n + 1);
              }}
            >
              Reload linked invoices
            </Button>
          </div>
        ) : null}
        {!data && loading ? (
          <p role="status">Opening original linked invoices…</p>
        ) : null}
        {data ? (
          <>
            <div className="sales-v2-order-invoices-context">
              <strong>
                {data.order.reference} · {data.order.customer.name}
              </strong>
              <small>
                {data.invoices.length > 1
                  ? "Partial-delivery path"
                  : "Linked invoice history"}{" "}
                · {fulfilmentQuantityText(data.order.lines)} ordered
              </small>
            </div>
            <div className="sales-v2-order-invoices-summary">
              <strong>{money(data.total)}</strong>
              <span>
                {data.containsUnrelatedItems
                  ? "Total invoiced for this order"
                  : "Total invoiced"}
              </span>
              <small>
                {units.length > 1 ? (
                  "Mixed units · Original quantities and separate handovers retained"
                ) : (
                  <>
                    {data.quantity}
                    {pieceOnly ? "" : ` ${units[0]}`} invoiced · {data.handed}
                    {pieceOnly ? "" : ` ${units[0]}`} handed over · {pending}
                    {pieceOnly ? "" : ` ${units[0]}`} awaiting handover
                  </>
                )}
              </small>
            </div>
            <h2>Linked invoices</h2>
            <div className="sales-v2-order-invoices-list">
              {data.invoices.map((invoice, index) => {
                const status =
                    invoice.due > 0
                      ? invoice.paid > 0
                        ? "Partially paid"
                        : "Unpaid"
                      : invoice.returned > 0 || !invoice.paid
                        ? "Settled"
                        : "Paid",
                  kind =
                    invoice.ready && invoice.custom
                      ? "mixed"
                      : invoice.custom
                        ? "custom"
                        : "ready-made",
                  methods = [
                    (invoice.invoiceAdvance ?? invoice.advance) > 0
                      ? `Advance ${money(invoice.invoiceAdvance ?? invoice.advance)}`
                      : "",
                    invoice.invoiceCredit
                      ? `Credit ${money(invoice.invoiceCredit)}`
                      : "",
                    ...invoice.methods.map(
                      (m) => `${m.method} ${money(m.amount)}`,
                    ),
                  ]
                    .filter(Boolean)
                    .join(" + "),
                  handover =
                    invoice.handed >= invoice.quantity
                      ? "Handed over"
                      : invoice.handed
                        ? `${invoice.handed} handed over · ${invoice.quantity - invoice.handed} pending`
                        : "Handover pending";
                return (
                  <Link
                    key={invoice.id}
                    className="sales-v2-order-invoice-event"
                    href={`/sales?visit=${invoice.id}&fromOrder=${id}`}
                  >
                    <div>
                      <strong>
                        {invoice.reference}
                        {index === 0 && data.invoices.length > 1
                          ? " · First delivery"
                          : data.next === null &&
                              index === data.invoices.length - 1 &&
                              data.quantity >=
                                data.order.lines.reduce(
                                  (n, l) => n + l.quantity - l.cancelled,
                                  0,
                                )
                            ? " · Final pieces"
                            : ""}
                      </strong>
                      <b>{money(invoice.invoiceTotal)}</b>
                    </div>
                    <p>
                      {units.length > 1
                        ? "Original mixed-unit items"
                        : pieceOnly
                          ? `${invoice.quantity} ${kind} pieces`
                          : `${invoice.quantity} ${units[0]}`}{" "}
                      · {status}
                    </p>
                    <small>
                      {methods ? `${methods} · ` : ""}
                      {handover}
                    </small>
                    {invoice.amount !== invoice.invoiceTotal ? (
                      <small>
                        Includes other items · {money(invoice.amount)} allocated
                        to this order
                      </small>
                    ) : null}
                  </Link>
                );
              })}
              {!data.invoices.length && !loading ? (
                <p>No linked issued invoices.</p>
              ) : null}
              {data.next !== null ? (
                <Button
                  variant="secondary"
                  disabled={loading}
                  onClick={() => setOffset(data.next!)}
                >
                  {loading ? "Loading invoices…" : "Show more linked invoices"}
                </Button>
              ) : null}
            </div>
            <p className="sales-v2-order-invoices-note">
              {data.containsUnrelatedItems
                ? "Invoice totals can include other items. Only original amounts allocated to this order contribute to the order total above."
                : `${data.invoices.length === 2 && data.next === null ? "Both invoices" : "Linked invoices"} preserve their own exact items and receipts. A combined one-invoice route is an alternative scenario, not an additional invoice here.`}
            </p>
            <Link
              className="sales-v2-record-option"
              href={`${destination}&view=advance`}
            >
              <span>View original advance and allocations</span>
              <span aria-hidden="true">›</span>
            </Link>
          </>
        ) : null}
      </div>
      {data ? (
        <footer className="sales-v2-fulfilment-footer">
          <strong>
            {data.order.reference} ·{" "}
            {units.length > 1
              ? "Mixed-unit invoice progress"
              : `${data.quantity}${pieceOnly ? "" : ` ${units[0]}`} invoiced · ${pending}${pieceOnly ? "" : ` ${units[0]}`} to hand over`}
          </strong>
          <ActionLink variant="primary" href={destination}>
            View order fulfillment
          </ActionLink>
          <small>All related records retained · no duplicated balances</small>
        </footer>
      ) : null}
    </section>
  );
}
