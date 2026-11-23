"use client";
import {
  paymentAllocation,
  visitTotals,
  type SalesVisit,
} from "@/lib/threadflo/sales-visit";
import { number } from "@/lib/threadflo/voucher-config";
import { Button, money } from "../ui";
import { useAuth } from "@/lib/auth";

export function InvoiceReview({
  visit,
  location,
  credit,
  busy,
  needsTaxReview,
  back,
  confirm,
  compact = false,
}: {
  visit: SalesVisit;
  location: string;
  credit: number;
  busy: boolean;
  needsTaxReview: boolean;
  back: () => void;
  confirm: () => void;
  compact?: boolean;
}) {
  const auth = useAuth();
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
  const creditApprovalRequired = Boolean(
    allocation?.remaining &&
    (!visit.document.h.party ||
      !["owner", "admin", "manager"].includes(auth.user?.role || "")),
  );
  const serviceOnly =
    visit.document.lines.length === 1 && visit.document.lines[0].serviceOnly;
  if (serviceOnly)
    return (
      <div
        className="sales-v2-service-review-content"
        data-figma-node="2548:13640"
      >
        <section className="sales-v2-service-review-details">
          <strong className="sales-v2-service-review-customer">
            {String(visit.document.h.customer_name || "Customer")}
            {visit.document.h.mobile
              ? ` · •••• ${String(visit.document.h.mobile).slice(-4)}`
              : ""}
          </strong>
          <div className="sales-v2-service-review-item">
            <span>{visit.document.lines[0].name}</span>
            <strong>{money(totals.net)}</strong>
          </div>
          {allocation?.allocations.length ? (
            allocation.allocations.map((payment) => (
              <div className="sales-v2-service-review-payment" key={payment.id}>
                <span>Received · {payment.mode}</span>
                <strong>{money(payment.amount)}</strong>
              </div>
            ))
          ) : (
            <div className="sales-v2-service-review-payment">
              <span>No money received</span>
              <strong>{money(0)}</strong>
            </div>
          )}
          <div className="sales-v2-service-review-outstanding">
            <strong>Outstanding</strong>
            <strong>{money(allocation?.remaining ?? totals.net)}</strong>
          </div>
          {allocation?.allocations.some((payment) => payment.change > 0) ? (
            <div className="sales-v2-service-review-payment">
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
        {needsTaxReview || creditApprovalRequired ? (
          <p role="alert" className="sales-v2-caption">
            {needsTaxReview
              ? "Review the service SAC and place of supply before issue."
              : "Record the actual payment, or obtain manager approval for this customer’s outstanding amount."}
          </p>
        ) : null}
        <Button
          variant="primary"
          disabled={
            busy ||
            !allocation ||
            needsTaxReview ||
            creditApprovalRequired ||
            !location
          }
          onClick={confirm}
        >
          {busy ? "Recording…" : "Issue service invoice"}
        </Button>
        <p className="sales-v2-caption">
          Issue only after verified service tax details.
        </p>
      </div>
    );
  return (
    <div
      className="wf-invoice-review"
      data-figma-node={
        visit.document.h.sale_type === "Wholesale" ? "2455:7908" : "2455:7519"
      }
    >
      <p className="wf-caption">
        {visit.document.lines.every((line) => line.serviceOnly)
          ? "Service"
          : String(visit.document.h.sale_type || "Retail")}{" "}
        · {String(visit.document.h.customer_name || "Walk-in")}
        {visit.document.h.mobile
          ? ` · •••• ${String(visit.document.h.mobile).slice(-4)}`
          : ""}
      </p>
      <section className="wf-review-card">
        <strong>
          {quantity}{" "}
          {visit.document.lines.every((line) => line.unit === "pcs")
            ? "pieces"
            : visit.document.lines.every((line) => line.serviceOnly)
              ? "service"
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
        {credit -
          (visit.advanceAllocations || []).reduce((n, a) => n + a.amount, 0) >
        0 ? (
          <div className="wf-review-row">
            <span>Customer credit applied</span>
            <strong>
              {money(
                credit -
                  (visit.advanceAllocations || []).reduce(
                    (n, a) => n + a.amount,
                    0,
                  ),
              )}
            </strong>
          </div>
        ) : null}
        {visit.advanceAllocations?.length ? (
          <div className="wf-review-row">
            <span>Prior advance applied</span>
            <strong>
              {money(
                visit.advanceAllocations.reduce((n, a) => n + a.amount, 0),
              )}
            </strong>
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
      {creditApprovalRequired ? (
        <p className="wf-tax-callout">
          Record the actual payment, or choose an identified customer with
          manager approval for the outstanding amount.
        </p>
      ) : null}
      <footer className="wf-action-bar">
        <Button
          variant="primary"
          disabled={
            busy ||
            !allocation ||
            needsTaxReview ||
            creditApprovalRequired ||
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
        {!compact ? (
          <Button disabled={busy} onClick={back}>
            Back to edit
          </Button>
        ) : null}
      </footer>
    </div>
  );
}
