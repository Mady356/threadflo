"use client";
import { useState } from "react";
import Link from "next/link";
import { Button, Sheet, TaskHeader, money } from "../ui";
import { accountingToday } from "@/lib/threadflo/accounting-date";
import type { SalesOrder } from "@/lib/threadflo/sales-order";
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
  advances,
  usage,
  revision,
  locked,
  busy,
  commit,
}: {
  order: SalesOrder;
  advances: OrderAdvance[];
  usage: {
    id: string;
    advanceId: string;
    visitId: string;
    amount: number;
    reference: string;
    date: string;
  }[];
  revision: number;
  locked: boolean;
  busy: boolean;
  commit: (request: Record<string, unknown>) => Promise<void>;
}) {
  const [open, setOpen] = useState(false),
    [amount, setAmount] = useState(""),
    [method, setMethod] = useState("UPI"),
    [reference, setReference] = useState(""),
    [received, setReceived] = useState(false);
  const total = advances.reduce((n, a) => n + Number(a.amount), 0),
    remaining = advances.reduce((n, a) => n + Number(a.remaining), 0),
    value = Number(amount),
    valid =
      amount.trim() !== "" &&
      Number.isFinite(value) &&
      value > 0 &&
      Math.abs(value * 100 - Math.round(value * 100)) < 1e-6 &&
      received &&
      reference.length <= 200;
  return (
    <div className="sales-v2-order-advance" data-figma-node="2475:10274">
      <TaskHeader
        title="Order advance"
        back={`/sales/orders/fulfilment?id=${order.id}&entity=${order.entity}`}
      />
      <div className="sales-v2-fulfilment-scroll">
        <h2>
          {order.reference} · {order.customer.name}
        </h2>
        <p className="sales-v2-caption">
          Advance allocation across partial invoices
        </p>
        <div className="sales-v2-advance-summary">
          <strong>{money(total)}</strong>
          <span>Original advance collected</span>
          <small>
            {money(total - remaining)} applied · {money(remaining)} still
            available
          </small>
        </div>
        <h2>Advance usage</h2>
        {advances.map((a) => (
          <article className="sales-v2-advance-event" key={a.id}>
            <div>
              <strong>Advance received on order</strong>
              <b>+{money(a.amount)}</b>
            </div>
            <small>
              {a.method} · {a.reference}
            </small>
            <small>{a.date} · not invoice revenue when first received</small>
          </article>
        ))}
        {usage.map((a) => (
          <Link
            className="sales-v2-advance-event"
            key={a.id}
            href={`/sales?visit=${a.visitId}`}
          >
            <div>
              <strong>Applied to {a.reference}</strong>
              <b>−{money(a.amount)}</b>
            </div>
            <small>{a.date} · linked invoice</small>
            <small>No additional cash receipt</small>
          </Link>
        ))}
        <p className="sales-v2-caption">
          Applying the same advance does not create another payment receipt or
          double-count cash.
        </p>
        <Button
          variant="navigation"
          disabled={locked}
          onClick={() => setOpen(true)}
        >
          Record advance actually received
        </Button>
      </div>
      <footer className="sales-v2-fulfilment-footer">
        <strong>
          {order.reference} · {money(remaining)} unapplied advance
        </strong>
        <Link
          className="tf-button tf-primary"
          href={`/sales/orders/fulfilment?id=${order.id}&entity=${order.entity}`}
        >
          View linked invoices
        </Link>
        <small>All related records retained · no duplicated balances</small>
      </footer>
      {open ? (
        <Sheet
          title="Record order advance"
          paused={busy}
          onClose={() => setOpen(false)}
        >
          <small>
            {order.reference} · {order.customer.name}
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
                orderRevision: order.revision,
                revision,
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
