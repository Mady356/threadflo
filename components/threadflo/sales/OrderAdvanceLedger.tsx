"use client";
import { shortRefs } from "@/lib/threadflo/short-reference";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Button, Sheet, TaskHeader, money } from "../ui";
import { accountingToday } from "@/lib/threadflo/accounting-date";
import type { SalesOrder } from "@/lib/threadflo/sales-order";
import {
  readOrderAdvancePage,
  appendOrderAdvancePage,
  type OrderAdvancePage,
} from "@/lib/threadflo/sales-order-advances";
export type OrderAdvance = {
  id: string;
  amount: number;
  remaining: number;
  method: string;
  reference: string;
  date: string;
};
export function OrderAdvanceLedger({
  order,
  locked,
  busy,
  commit,
}: {
  order: SalesOrder;
  locked: boolean;
  busy: boolean;
  commit: (request: Record<string, unknown>) => Promise<void>;
}) {
  const [open, setOpen] = useState(false),
    [amount, setAmount] = useState(""),
    [method, setMethod] = useState("UPI"),
    [reference, setReference] = useState(""),
    [received, setReceived] = useState(false);
  const [data, setData] = useState<OrderAdvancePage | null>(null),
    [offset, setOffset] = useState(0),
    [loading, setLoading] = useState(true),
    [failure, setFailure] = useState(""),
    [attempt, setAttempt] = useState(0),
    current = useRef<OrderAdvancePage | null>(null);
  useEffect(() => {
    const abort = new AbortController();
    setLoading(true);
    setFailure("");
    void (async () => {
      try {
        const r = await fetch(
            `/api/sales/fulfilment?${new URLSearchParams({ entity: order.entity, order: order.id, view: "advance", offset: String(offset) })}`,
            { cache: "no-store", signal: abort.signal },
          ),
          b = await r.json();
        if (!r.ok)
          throw Error(b.error || "Original advance ledger unavailable.");
        const page = readOrderAdvancePage(b, order.id, order.entity, offset),
          next =
            offset && current.current
              ? appendOrderAdvancePage(current.current, page)
              : page;
        if (!abort.signal.aborted) {
          current.current = next;
          setData(next);
        }
      } catch (e) {
        if (!abort.signal.aborted)
          setFailure(
            e instanceof Error
              ? e.message
              : "Original advance ledger unavailable.",
          );
      } finally {
        if (!abort.signal.aborted) setLoading(false);
      }
    })();
    return () => abort.abort();
  }, [order.id, order.entity, offset, attempt]);
  const total = data?.received,
    remaining = data?.remaining,
    value = Number(amount),
    valid =
      amount.trim() !== "" &&
      Number.isFinite(value) &&
      value > 0 &&
      Math.abs(value * 100 - Math.round(value * 100)) < 1e-6 &&
      received &&
      reference.length <= 200;
  return (
    <div
      className="sales-v2-order-advance sales-v2-order-invoices"
      data-figma-node="2475:10274"
    >
      <TaskHeader
        title="Order advance"
        backIcon="invoice-wholesale"
        back={`/sales/orders/fulfilment?id=${order.id}&entity=${order.entity}&view=progress`}
      />
      <div className="sales-v2-order-invoices-scroll">
        {failure ? (
          <div role="alert">
            {failure}
            <Button
              disabled={loading}
              onClick={() => {
                current.current = null;
                setData(null);
                setOffset(0);
                setAttempt((n) => n + 1);
              }}
            >
              Reload original advance ledger
            </Button>
          </div>
        ) : null}
        {!data && loading ? (
          <p role="status">Opening the advance…</p>
        ) : null}
        {data ? (
          <>
            <div className="sales-v2-order-invoices-context">
              <strong>
                {shortRefs(data.order.reference)} · {data.order.customer.name}
              </strong>
              <small>Advance allocation across partial invoices</small>
            </div>
            <div className="sales-v2-order-invoices-summary">
              <strong>{money(total!)}</strong>
              <span>Advance collected</span>
              <small>
                {money(data.applied)} applied · {money(remaining!)} still
                available
              </small>
            </div>
            <h2>Advance usage</h2>
            <div className="sales-v2-order-invoices-list">
              {data.events.map((e) => {
                const quantities = Object.entries(e.quantities),
                  pcs =
                    quantities.length === 1 &&
                    ["pc", "pcs", "piece", "pieces"].includes(
                      quantities[0][0].toLowerCase(),
                    ),
                  description = pcs
                    ? `${quantities[0][1]} ${e.ready && e.custom ? "mixed" : e.custom ? "finished custom" : "ready-made"} pieces`
                    : quantities.map(([unit, n]) => `${n} ${unit}`).join(" · "),
                  content = (
                    <>
                      <div>
                        <strong>
                          {e.kind === "received"
                            ? "Advance received on order"
                            : `Applied to ${e.reference}`}
                        </strong>
                        <b>
                          {e.kind === "received" ? "+" : "−"}
                          {money(e.amount)}
                        </b>
                      </div>
                      <p>
                        {e.kind === "received"
                          ? "Before invoicing · separate financial entry"
                          : `${description} · ${e.invoiceOrdinal === 1 ? "first invoice" : e.invoiceOrdinal === 2 ? "second invoice" : `invoice ${e.invoiceOrdinal}`}`}
                      </p>
                      <small>
                        {e.kind === "received"
                          ? "Not invoice revenue when first received"
                          : `${e.balanceExact ? "Remaining available" : "Balance at same recorded time"} · ${money(e.remainingAfter)}`}
                      </small>
                    </>
                  );
                return e.kind === "applied" ? (
                  <Link
                    key={`${e.kind}:${e.id}`}
                    className="sales-v2-order-invoice-event"
                    href={`/sales?visit=${e.visitId}`}
                  >
                    {content}
                  </Link>
                ) : (
                  <article
                    key={`${e.kind}:${e.id}`}
                    className="sales-v2-order-invoice-event"
                  >
                    {content}
                  </article>
                );
              })}
              {!data.events.length && !loading ? (
                <p>No advance receipts recorded for this order.</p>
              ) : null}
              {data.next !== null ? (
                <Button
                  variant="secondary"
                  disabled={loading}
                  onClick={() => setOffset(data.next!)}
                >
                  {loading
                    ? "Loading original events…"
                    : "Show more advance events"}
                </Button>
              ) : null}
            </div>
            <p className="sales-v2-order-invoices-note">
              Applying the same advance does not create another payment receipt
              or double-count cash. A combined invoice is an alternative.
            </p>
            {data.order.status === "open" &&
            data.order.lines.some(
              (l) => l.quantity > l.invoiced + l.cancelled,
            ) ? (
              <Button
                variant="navigation"
                disabled={locked || loading || Boolean(failure)}
                onClick={() => setOpen(true)}
              >
                Record advance actually received
              </Button>
            ) : null}
          </>
        ) : null}
      </div>
      {data ? (
        <footer className="sales-v2-fulfilment-footer">
          <strong>
            {shortRefs(data.order.reference)} · {money(remaining!)} unapplied advance
          </strong>
          <Link
            className="tf-button tf-primary"
            href={`/sales/orders/fulfilment?id=${order.id}&entity=${order.entity}&view=progress`}
          >
            View linked invoices
          </Link>
          <small>Nothing is counted twice.</small>
        </footer>
      ) : null}
      {open && data ? (
        <Sheet
          title="Record order advance"
          paused={busy}
          onClose={() => setOpen(false)}
        >
          <small>
            {shortRefs(order.reference)} · {order.customer.name}
          </small>
          <label>
            Amount actually received
            <input
              aria-label="Advance received"
              disabled={locked}
              inputMode="decimal"
              type="number"
              min="0.01"
              step="0.01"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          </label>
          <label>
            Payment method
            <select
              disabled={locked}
              value={method}
              onChange={(e) => setMethod(e.target.value)}
            >
              {["Cash", "UPI", "Bank transfer", "Card"].map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
          </label>
          <label>
            Payment reference (optional)
            <input
              disabled={locked}
              value={reference}
              onChange={(e) => setReference(e.target.value)}
              maxLength={200}
            />
          </label>
          <label className="sales-v2-checkbox">
            <input
              type="checkbox"
              disabled={locked}
              checked={received}
              onChange={(e) => setReceived(e.target.checked)}
            />
            I confirm this money was actually received.
          </label>
          <Button
            variant="primary"
            disabled={locked || !valid}
            onClick={async () => {
              setOpen(false);
              await commit({
                action: "advance",
                orderRevision: data.order.revision,
                revision: data.fulfilmentRevision,
                amount: value,
                method,
                reference,
                date: accountingToday(),
                received,
              });
            }}
          >
            Confirm advance receipt
          </Button>
          <small>
            Records a customer liability, not an invoice or inventory movement.
          </small>
        </Sheet>
      ) : null}
    </div>
  );
}
