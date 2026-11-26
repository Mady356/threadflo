"use client";
import { useEffect, useState } from "react";
import type { SalesVisit } from "@/lib/threadflo/sales-visit";
import { visitTotals, paymentAllocation } from "@/lib/threadflo/sales-visit";
import { TaskHeader, Button, Sheet, money } from "../ui";
import { InvoiceReview } from "./InvoiceReview";
export function ServiceInvoiceCheckout({
  visit,
  busy,
  needsTaxReview,
  error,
  uncertain,
  update,
  onBack,
  onTax,
  onConfirm,
  onReconcile,
  onRetry,
  verifiedOriginal = false,
}: {
  visit: SalesVisit;
  busy: boolean;
  needsTaxReview: boolean;
  error: string;
  uncertain: boolean;
  update: (fn: (v: SalesVisit) => void) => void;
  onBack: () => void;
  onTax: () => void;
  onConfirm: () => void;
  onReconcile: () => void;
  onRetry: () => void | Promise<unknown>;
  verifiedOriginal?: boolean;
}) {
  const [review, setReview] = useState(false),
    [payment, setPayment] = useState(false),
    [retryingOriginal, setRetryingOriginal] = useState(false);
  const reviewBusy = verifiedOriginal ? retryingOriginal : busy;
  async function confirmReviewed() {
    if (!verifiedOriginal) {
      onConfirm();
      return;
    }
    if (retryingOriginal) return;
    setRetryingOriginal(true);
    try {
      await onRetry();
    } finally {
      setRetryingOriginal(false);
    }
  }
  useEffect(() => {
    if (error || uncertain) setReview(false);
  }, [error, uncertain]);
  const totals = visitTotals(visit),
    line = visit.document.lines[0];
  let allocation: ReturnType<typeof paymentAllocation> | undefined;
  try {
    allocation = paymentAllocation(visit.payments, totals.net);
  } catch {}
  return (
    <section
      className="sales-v2-service-checkout sales-v2-custody"
      data-figma-node="2548:13614"
    >
      <TaskHeader
        title="Service checkout"
        context={`${visit.document.h.custody_reference || "Customer alteration"} · ${visit.document.h.customer_name || ""}`}
        onBack={onBack}
        disabled={busy}
      />
      <div className="sales-v2-custody-scroll">
        <small>
          SERVICE · {String(visit.document.h.custody_reference || "")}
        </small>
        <h2>Alteration service</h2>
        <div className="sales-v2-service-customer">
          <small>Customer</small>
          <strong>
            {String(visit.document.h.customer_name || "")}
            {visit.document.h.mobile
              ? ` · •••• ${String(visit.document.h.mobile).slice(-4)}`
              : ""}
          </strong>
        </div>
        <h3>Service</h3>
        <div className="sales-v2-service-line">
          <strong>{line.name} · 1 service</strong>
          <b>{money(totals.net)}</b>
          <small>
            {String(line.custodyGarment || "Garment")} · customer-owned
          </small>
        </div>
        <button
          className="sales-v2-service-row"
          disabled={busy}
          onClick={onTax}
        >
          <span>Service tax details</span>
          <strong>{needsTaxReview ? "Review required" : "Verified"} ›</strong>
        </button>
        <button
          className="sales-v2-service-row"
          disabled={busy}
          onClick={() => setPayment(true)}
          aria-label={`Received via ${visit.payments.map((p) => `${p.mode} ${money(p.amount)}`).join(" + ") || "Not recorded"}`}
        >
          <span>Received via</span>
          <strong>
            {visit.payments.length === 1 && allocation?.remaining === 0
              ? visit.payments[0].mode
              : visit.payments.length
                ? visit.payments
                    .map((p) => `${p.mode} ${money(p.amount)}`)
                    .join(" + ")
                : "Not recorded"}
          </strong>
        </button>
        <div className="sales-v2-service-total">
          <strong>Total</strong>
          <b>{money(totals.net)}</b>
        </div>
        <p className="sales-v2-custody-footnote">
          Service only · no merchandise or barcode sold
        </p>
        {error && !verifiedOriginal ? (
          <div role="alert" className="sales-v2-warning">
            {error}
            {uncertain ? (
              <>
                <Button onClick={onReconcile}>Check saved result</Button>
                <Button onClick={onRetry}>Retry same operation</Button>
              </>
            ) : null}
          </div>
        ) : null}
      </div>
      <footer className="sales-v2-custody-footer">
        <strong>
          1 service · {money(allocation?.paid || 0)} received
          {allocation?.remaining
            ? ` · ${money(allocation.remaining)} outstanding`
            : ""}
        </strong>
        <Button
          variant="primary"
          disabled={reviewBusy || !allocation}
          onClick={() => setReview(true)}
        >
          Review service invoice
        </Button>
        {verifiedOriginal ? (
          <small>Original request verified · retry with same ID</small>
        ) : null}
      </footer>
      {payment ? (
        <Sheet
          title="Actual payment received"
          paused={busy}
          onClose={() => setPayment(false)}
        >
          <p>
            Enter only money actually received. No receipt is posted until
            invoice confirmation.
          </p>
          <label>
            Method
            <select
              aria-label="Service payment method"
              disabled={busy}
              value={visit.payments[0]?.mode || "UPI"}
              onChange={(e) =>
                update((v) => {
                  v.payments = [
                    {
                      id: v.payments[0]?.id || crypto.randomUUID(),
                      mode: e.target.value as "UPI",
                      amount: v.payments[0]?.amount || 0,
                    },
                  ];
                })
              }
            >
              {["UPI", "Cash", "Bank transfer", "Card"].map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
          </label>
          <label>
            Amount received
            <input
              aria-label="Service amount received"
              disabled={busy}
              type="number"
              min="0"
              step="0.01"
              inputMode="decimal"
              value={visit.payments[0]?.amount || 0}
              onChange={(e) =>
                update((v) => {
                  v.payments = [
                    {
                      id: v.payments[0]?.id || crypto.randomUUID(),
                      mode: v.payments[0]?.mode || "UPI",
                      amount: Number(e.target.value),
                    },
                  ];
                })
              }
            />
          </label>
          <Button
            variant="primary"
            disabled={busy || !allocation}
            onClick={() => {
              update((v) => {
                v.payments = v.payments.filter((p) => p.amount > 0);
              });
              setPayment(false);
            }}
          >
            Done
          </Button>
        </Sheet>
      ) : null}
      {review ? (
        <div className="sales-v2-service-review">
          <Sheet
            title="Review service invoice"
            paused={reviewBusy}
            onClose={() => setReview(false)}
          >
            <InvoiceReview
              compact
              visit={visit}
              location="Customer-owned garment · service only"
              credit={0}
              busy={reviewBusy}
              needsTaxReview={needsTaxReview}
              back={() => setReview(false)}
              confirm={() => void confirmReviewed()}
            />
          </Sheet>
        </div>
      ) : null}
    </section>
  );
}
