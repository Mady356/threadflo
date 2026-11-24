"use client";
import { useEffect, useState, type ReactNode } from "react";
import { Button, Sheet, money } from "../ui";
import type { SalesVisit } from "@/lib/threadflo/sales-visit";
type Advance = { id: string; remaining: number; reference: string };
export function CheckoutAdvance({
  visit,
  total,
  busy,
  update,
  verifiedAdvances,
  renderEntry,
}: {
  visit: SalesVisit;
  total: number;
  busy: boolean;
  update: (fn: (v: SalesVisit) => void) => void;
  verifiedAdvances?: Advance[];
  renderEntry?: (state: {
    available: number;
    applied: number;
    disabled: boolean;
    open: () => void;
  }) => ReactNode;
}) {
  const orders = JSON.stringify(
      [
        ...new Set(
          visit.document.lines.map((l) => l.sourceSalesOrderId).filter(Boolean),
        ),
      ].sort(),
    ),
    entity = String(visit.document.h.company_entity_id),
    customer = String(visit.document.h.party || "");
  const [advances, setAdvances] = useState<Advance[]>([]),
    [error, setError] = useState(""),
    [open, setOpen] = useState(false),
    [amount, setAmount] = useState(""),
    [attempt, setAttempt] = useState(0);
  useEffect(() => {
    setAdvances([]);
    setError("");
    if (verifiedAdvances !== undefined) return;
    const ids = JSON.parse(orders) as string[];
    if (!ids.length) return;
    const controller = new AbortController();
    void Promise.all(
      ids.map(async (order) => {
        const response = await fetch(
            `/api/sales/fulfilment?${new URLSearchParams({ entity, order })}`,
            { cache: "no-store", signal: controller.signal },
          ),
          body = await response.json();
        if (!response.ok || body.order?.customer?.id !== customer)
          throw Error(body.error || "Advance customer changed.");
        return body.advances as Advance[];
      }),
    )
      .then((rows) => {
        if (!controller.signal.aborted)
          setAdvances(rows.flat().filter((a) => Number(a.remaining) > 0));
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      });
    return () => controller.abort();
  }, [orders, entity, customer, attempt, verifiedAdvances]);
  const actualAdvances =
    verifiedAdvances === undefined
      ? advances
      : verifiedAdvances.filter((row) => row.remaining > 0);
  const applied = (visit.advanceAllocations || []).reduce(
      (n, a) => n + a.amount,
      0,
    ),
    other = (visit.credits || []).reduce((n, a) => n + a.amount, 0),
    available = actualAdvances.reduce((n, a) => n + Number(a.remaining), 0),
    requested = Number(amount),
    valid =
      amount.trim() !== "" &&
      Number.isFinite(requested) &&
      requested >= 0 &&
      Math.abs(requested * 100 - Math.round(requested * 100)) < 1e-6 &&
      requested <= Math.min(total - other, available);
  function apply() {
    if (!valid) return;
    let remaining = requested;
    const selected: { id: string; amount: number }[] = [];
    for (const source of actualAdvances) {
      const amount = Math.min(remaining, Number(source.remaining));
      if (amount > 0) selected.push({ id: source.id, amount });
      remaining = Math.round((remaining - amount) * 100) / 100;
    }
    update((v) => {
      v.advanceAllocations = selected;
      if (
        v.payments.length === 1 &&
        Math.abs(v.payments[0].amount - (total - applied - other)) < 0.001
      )
        v.payments[0].amount = Math.max(0, total - requested - other);
    });
    setOpen(false);
  }
  return (
    <>
      {error ? (
        <div role="status" className="sales-v2-warning">
          {error}
          <Button onClick={() => setAttempt((n) => n + 1)}>
            Retry advance check
          </Button>
          {applied ? (
            <Button
              disabled={busy}
              onClick={() =>
                update((v) => {
                  v.advanceAllocations = [];
                })
              }
            >
              Remove draft advance
            </Button>
          ) : null}
        </div>
      ) : null}
      {renderEntry ? (
        renderEntry({
          available,
          applied,
          disabled: busy || Boolean(error),
          open: () => {
            setAmount(String(applied || Math.min(total - other, available)));
            setOpen(true);
          },
        })
      ) : available > 0 || applied > 0 ? (
        <button
          className="sales-v2-credit-entry"
          disabled={busy || Boolean(error)}
          onClick={() => {
            setAmount(String(applied || Math.min(total - other, available)));
            setOpen(true);
          }}
        >
          <span>Order advance</span>
          <strong>
            {money(applied || available)} {applied ? "applied" : "available"} ›
          </strong>
        </button>
      ) : null}
      {open ? (
        <div className="sales-v2-credit-sheet">
          <Sheet title="Apply order advance" onClose={() => setOpen(false)}>
            <small>Previously recorded money · not a new payment</small>
            <div className="sales-v2-inline-row">
              <span>Available</span>
              <strong>{money(available)}</strong>
            </div>
            <label>
              <span>Apply to this invoice</span>
              <input
                aria-label="Advance amount"
                type="number"
                inputMode="decimal"
                min="0"
                step="0.01"
                max={Math.min(total - other, available)}
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </label>
            <Button variant="primary" disabled={busy || !valid} onClick={apply}>
              Apply to checkout
            </Button>
            <small>Applied only when the invoice is issued.</small>
          </Sheet>
        </div>
      ) : null}
    </>
  );
}
