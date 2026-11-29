"use client";
import { useEffect, useState } from "react";
import type { SalesVisit } from "@/lib/threadflo/sales-visit";
import { visitTotals, paymentAllocation } from "@/lib/threadflo/sales-visit";
import { CheckoutPaymentBreakdown } from "./SalesCheckoutEditors";
import { TaskHeader, Button, Sheet, RecordIdentity, money } from "../ui";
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
    [method, setMethod] = useState<SalesVisit["payments"][number]["mode"]>("UPI"),
    [amount, setAmount] = useState(""),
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
  function editPayment(preferred = visit.payments[0]?.mode || "UPI") {
    setMethod(preferred);
    setAmount(String(visit.payments[0]?.amount || 0));
    setPayment(true);
  }
  const stagedPayment = {id: visit.payments[0]?.id || "", mode: method, amount: Number(amount)};
  let validPayment = false;
  try {
    paymentAllocation([stagedPayment], totals.net);
    validPayment = amount.trim().length > 0 && Number.isSafeInteger(Math.round(Number(amount) * 100));
  } catch {}
  return (
    <section
      className="sales-v2-service-checkout sales-v2-custody"
      data-figma-node="2959:32888"
    >
      <TaskHeader
        title="Service checkout"
        context={`${visit.document.h.custody_reference || "Customer alteration"} · ${visit.document.h.customer_name || ""}`}
        onBack={onBack}
        disabled={busy}
      />
      <div className="sales-v2-custody-scroll">
        <div className="tf-directory-row">
          <RecordIdentity name={line.name} detail={["1 service", "customer-owned", line.custodyGarment].filter(Boolean).join(" · ")} />
          <span>{money(totals.net)}</span>
        </div>
        <button className="tf-directory-row" disabled={busy} onClick={onTax}>
          <RecordIdentity name="Service tax details" detail={needsTaxReview ? "Review required" : "View breakdown"} />
          <span aria-hidden="true">›</span>
        </button>
        <div className="tf-review-value"><span>Total</span><span>{money(totals.net)}</span></div>
        <h2>Payment</h2>
        <div className="service-payment-methods" role="group" aria-label="Service payment method">
          {(["UPI","Cash","Bank transfer"] as const).map(mode =>
            <Button key={mode} variant={visit.payments.length === 1 && visit.payments[0].mode === mode ? "primary" : "secondary"}
              aria-pressed={visit.payments.length === 1 && visit.payments[0].mode === mode} disabled={busy}
              onClick={() => editPayment(mode)}>{mode === "Bank transfer" ? "Bank" : mode}</Button>)}
        </div>
        <button className="tf-review-value service-payment-received" disabled={busy} onClick={() => editPayment()}
          aria-label={`Received via ${visit.payments.map(p => p.mode + " " + money(p.amount)).join(" + ") || "Not recorded"}`}>
          <span>{visit.payments.length ? "Received · " + visit.payments.map(p => p.mode === "Bank transfer" ? "Bank" : p.mode).join(" + ") : "Received"}</span>
          <span>{allocation ? money(allocation.paid) : "Review amount"}</span>
        </button>
        <p className="production-caption">Service only. No merchandise or barcode sold.</p>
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
          1 service · {money(totals.net)}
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
      {payment && visit.payments.length > 1 ? (
        <CheckoutPaymentBreakdown visit={visit} credit={0} busy={busy} update={update} close={() => setPayment(false)}/>
      ) : payment ? (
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
              value={method}
              onChange={e => setMethod(e.target.value as typeof method)}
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
              value={amount}
              onChange={e => setAmount(e.target.value)}
            />
          </label>
          <Button
            variant="primary"
            disabled={busy || !validPayment}
            onClick={() => {
              update((v) => {
                v.payments = stagedPayment.amount > 0 ? [{...stagedPayment, id:stagedPayment.id || crypto.randomUUID()}] : [];
              });
              setPayment(false);
            }}
          >
            Done
          </Button>
        </Sheet>
      ) : null}
      {review ? (
        <InvoiceReview checkout visit={visit} location="Customer-owned garment · service only"
          credit={0} busy={reviewBusy} needsTaxReview={needsTaxReview}
          back={() => setReview(false)} confirm={() => void confirmReviewed()}/>
      ) : null}
    </section>
  );
}
