"use client";
import {
  paymentAllocation,
  visitTotals,
  type SalesVisit,
} from "@/lib/threadflo/sales-visit";
import { number } from "@/lib/threadflo/voucher-config";
import { Button, money } from "../ui";

export function InvoiceReview({
  visit,
  location,
  credit,
  busy,
  needsTaxReview,
  back,
  confirm,
}: {
  visit: SalesVisit;
  location: string;
  credit: number;
  busy: boolean;
  needsTaxReview: boolean;
  back: () => void;
  confirm: () => void;
}) {
  const totals = visitTotals(visit),
    quantity = visit.document.lines.reduce(
      (sum, line) => sum + number(line.qty),
      0,
    );
  let allocation: ReturnType<typeof paymentAllocation> | undefined;
  try {
    allocation = paymentAllocation(
      visit.payments,
      Math.max(0, totals.net - credit),
    );
  } catch {}
  return (
    <div
      className="wf-invoice-review"
      data-figma-node={
        visit.document.h.sale_type === "Wholesale" ? "2188:22169" : "2188:22031"
      }
    >
      <p className="wf-caption">
        {String(visit.document.h.sale_type || "Retail")} ·{" "}
        {String(visit.document.h.customer_name || "Walk-in")}
        {visit.document.h.mobile ? ` · ${String(visit.document.h.mobile)}` : ""}
      </p>
      <section className="wf-review-card">
        <strong>
          {quantity}{" "}
          {visit.document.lines.every((line) => line.unit === "pcs")
            ? "pieces"
            : "units"}{" "}
          · {visit.document.lines.length} products
        </strong>
        <small>Selling from {location || "Choose godown"}</small>
      </section>
      <section className="wf-review-card">
        {totals.lines.map((line) => (
          <div className="wf-review-row" key={line.id}>
            <span>
              {line.name} · {number(line.qty)} {String(line.unit || "pcs")}
            </span>
            <strong>{money(line.amount)}</strong>
          </div>
        ))}
      </section>
      <p className="wf-tax-callout">
        {needsTaxReview
          ? "Review configured HSN, rate and place of supply before issue."
          : "Tax included in reviewed totals."}
      </p>
      <section className="wf-review-card">
        <div className="wf-review-row">
          <strong>Grand total</strong>
          <strong>{money(totals.net)}</strong>
        </div>
        {credit > 0 ? (
          <div className="wf-review-row">
            <span>Customer credit applied</span>
            <strong>{money(credit)}</strong>
          </div>
        ) : null}
        {allocation?.allocations.map((payment) => (
          <div className="wf-review-row" key={payment.id}>
            <span>Received · {payment.mode}</span>
            <strong>{money(payment.amount)}</strong>
          </div>
        ))}
        <div className="wf-review-row">
          <span>Outstanding</span>
          <strong>
            {money(allocation?.remaining ?? Math.max(0, totals.net - credit))}
          </strong>
        </div>
        {allocation?.allocations.some((payment) => payment.change > 0) ? (
          <div className="wf-review-row">
            <span>Cash change</span>
            <strong>
              {money(
                allocation.allocations.reduce(
                  (sum, payment) => sum + payment.change,
                  0,
                ),
              )}
            </strong>
          </div>
        ) : null}
      </section>
      <p className="wf-caption">
        Finalize records the invoice and confirmed receipts together.
      </p>
      <footer className="wf-action-bar">
        <Button
          variant="primary"
          disabled={
            busy ||
            !allocation ||
            needsTaxReview ||
            !visit.document.lines.length ||
            !location
          }
          onClick={confirm}
        >
          {busy
            ? "Recording…"
            : visit.exchange
              ? "Confirm exchange"
              : "Finalize invoice"}
        </Button>
        <Button disabled={busy} onClick={back}>
          Back to edit
        </Button>
      </footer>
    </div>
  );
}
