"use client";
import { useEffect, useState, type ReactNode } from "react";
import type { SalesVisit } from "@/lib/threadflo/sales-visit";
import type { SalesOrderFulfilmentState } from "@/lib/threadflo/sales-fulfilment";
import { paymentAllocation, visitTotals } from "@/lib/threadflo/sales-visit";
import {
  orderCheckoutSourceId,
  readOrderCheckoutSource,
  orderCheckoutPresentation,
} from "@/lib/threadflo/order-checkout-presentation";
import { Button, Sheet, TaskHeader, money } from "../ui";
import { CheckoutAdvance } from "./CheckoutAdvance";
import { loadCheckoutCredit } from "./CheckoutCredit";
import "./order-invoice-checkout.css";
const word = (n: number) =>
  [
    "zero",
    "one",
    "two",
    "three",
    "four",
    "five",
    "six",
    "seven",
    "eight",
    "nine",
    "ten",
  ][n] || String(n);
/** F09/16/23 and F10/17/24 compose the same real checkout callbacks. No quote,
 * invoice number, payment or advance allocation is created by this display. */
export function OrderInvoiceCheckout({
  visit,
  location,
  busy,
  error,
  credit,
  canCredit,
  needsTaxReview,
  update,
  onBack,
  onPayment,
  onMissingTax,
  onConfirm,
  onComplexCredit,
  review,
  setReview,
  children,
}: {
  visit: SalesVisit;
  location: string;
  busy: boolean;
  error: string;
  credit: number;
  canCredit: boolean;
  needsTaxReview: boolean;
  update: (fn: (visit: SalesVisit) => void) => void;
  onBack: () => void;
  onPayment: () => void;
  onMissingTax: () => void;
  onConfirm: () => void;
  onComplexCredit: () => void;
  review: boolean;
  setReview: (review: boolean) => void;
  children?: ReactNode;
}) {
  const [source, setSource] = useState<SalesOrderFulfilmentState | null>(null),
    [failure, setFailure] = useState(""),
    [attempt, setAttempt] = useState(0),
    [loading, setLoading] = useState(true);
  const order = orderCheckoutSourceId(visit)!,
    entity = String(visit.document.h.company_entity_id),
    customer = String(visit.document.h.party || "");
  const [creditChecked, setCreditChecked] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    setCreditChecked(false);
    // Unused customer credit is a real financial option. Retain the complete
    // existing checkout whenever it is available or cannot be verified.
    void loadCheckoutCredit(entity, customer, controller.signal)
      .then((grants) => {
        if (controller.signal.aborted) return;
        if (grants.some((grant) => grant.remaining > 0)) onComplexCredit();
        else setCreditChecked(true);
      })
      .catch(() => {
        if (!controller.signal.aborted) onComplexCredit();
      });
    return () => controller.abort();
  }, [entity, customer, onComplexCredit]);
  useEffect(() => {
    const controller = new AbortController();
    setSource(null);
    setFailure("");
    setLoading(true);
    void fetch(
      `/api/sales/fulfilment?${new URLSearchParams({ entity, order })}`,
      { cache: "no-store", signal: controller.signal },
    )
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok)
          throw Error(body.error || "Original Sales Order unavailable");
        return body;
      })
      .then((body) => {
        if (!controller.signal.aborted) setSource(body);
      })
      .catch((reason) => {
        if (!controller.signal.aborted)
          setFailure(
            reason instanceof Error
              ? reason.message
              : "Original order unavailable",
          );
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [order, entity, customer, attempt]);
  let checked: SalesOrderFulfilmentState | null = null,
    sourceError = failure;
  if (source)
    try {
      checked = readOrderCheckoutSource(source, visit);
    } catch (reason) {
      sourceError =
        reason instanceof Error
          ? reason.message
          : "Original source could not be verified";
    }
  const model = checked ? orderCheckoutPresentation(visit, checked) : null,
    totals = visitTotals(visit);
  let allocation: ReturnType<typeof paymentAllocation> | undefined;
  try {
    allocation = paymentAllocation(
      visit.payments,
      Math.max(0, totals.net - credit),
    );
  } catch {}
  const payable = visit.payments.reduce(
      (sum, payment) => sum + payment.amount,
      0,
    ),
    methods = visit.payments.map((payment) => payment.mode).join(" + "),
    disabled =
      busy ||
      loading ||
      !creditChecked ||
      Boolean(sourceError) ||
      !model ||
      !allocation ||
      !location,
    reviewDisabled =
      disabled ||
      needsTaxReview ||
      Boolean(allocation?.remaining && !canCredit);
  const note = model
    ? model.kind === "combined"
      ? `One invoice for all ${word(model.count)} pieces. No handover yet.`
      : model.kind === "remaining"
        ? `First invoice ${model.priorReferences.join(" / ") || "already recorded"} stays unchanged.`
        : `${model.remaining} unfinished pieces remain unbilled on ${checked!.order.reference}.`
    : "Original order must be verified before issue.";
  return (
    <section
      className="sales-v2-task tf-order-checkout"
      aria-label="Invoice checkout"
      data-figma-node={
        model?.kind === "combined"
          ? "2470:8831"
          : model?.kind === "remaining"
            ? "2470:9363"
            : "2470:9097"
      }
    >
      <TaskHeader
        title="Checkout"
        backIcon="invoice"
        disabled={busy}
        onBack={onBack}
      />
      <div className="tf-order-checkout-scroll">
        {loading ? <p role="status">Loading original Sales Order…</p> : null}
        {sourceError ? (
          <div role="alert">
            <p>{sourceError}</p>
            <Button
              disabled={busy || loading}
              onClick={() => setAttempt((value) => value + 1)}
            >
              Reload original order
            </Button>
          </div>
        ) : null}
        {model && checked ? (
          <>
            <header className="tf-order-checkout-source">
              <strong>
                {checked.order.reference} · {checked.order.customer.name}
              </strong>
              <p>
                {model.kind === "combined"
                  ? `Combined invoice · ${word(model.count)} pieces`
                  : model.kind === "remaining"
                    ? `Remaining invoice · ${word(model.count)} ${model.selectionLabel} pieces`
                    : `Partial invoice · ${word(model.count)} ${model.selectionLabel} pieces`}
              </p>
              <small>Retail · {location}</small>
            </header>
            <div className="tf-order-checkout-title">
              <h2>Invoice items</h2>
              <small>
                {model.kind === "combined"
                  ? `${model.count} pcs`
                  : "Selected quantities"}
              </small>
            </div>
            <div className="tf-order-checkout-groups">
              {model.groups.map((group) => (
                <section key={group.key}>
                  <div>
                    <strong>{group.title}</strong>
                    <b>{money(group.amount)}</b>
                  </div>
                  <p>{group.description}</p>
                </section>
              ))}
            </div>
            <div className="tf-order-checkout-quote">
              <span>Invoice quote</span>
              <strong>{money(totals.net)}</strong>
            </div>
            <h2 className="tf-order-checkout-payment-title">
              Payment allocation
            </h2>
            <CheckoutAdvance
              visit={visit}
              total={totals.net}
              busy={busy}
              update={update}
              verifiedAdvances={checked.advances}
              renderEntry={({
                available,
                applied,
                disabled: advanceDisabled,
                open,
              }) => (
                <div className="tf-order-checkout-advance">
                  <small>Original order advance</small>
                  <p>
                    {model.originalAdvance
                      ? `${money(model.originalAdvance)} collected earlier`
                      : "No order advance recorded"}
                  </p>
                  <Button
                    variant="navigation"
                    disabled={advanceDisabled || (!available && !applied)}
                    onClick={open}
                  >
                    <span>Apply to this invoice</span>
                    <strong>{money(applied)}</strong>
                  </Button>
                  <div className="tf-order-checkout-prior">
                    <span>Already applied</span>
                    <span>
                      {money(model.alreadyApplied)}
                      {model.priorReferences.length
                        ? ` to ${model.priorReferences.join(" / ")}`
                        : ""}
                    </span>
                  </div>
                  <small className="tf-order-checkout-unused">
                    Unused advance after issue ·{" "}
                    {money(Math.max(0, available - applied))}
                  </small>
                </div>
              )}
            />
            <Button
              variant="navigation"
              className="tf-order-checkout-new-payment"
              disabled={busy}
              onClick={onPayment}
            >
              <span>
                <strong>
                  New payment{methods ? ` · ${methods}` : " · not recorded"}
                </strong>
                <b>{money(payable)}</b>
              </span>
              <small>
                Staff records receipt separately; no automatic gateway
                verification.
              </small>
            </Button>
            <p className="tf-order-checkout-tax-note">
              HSN/GST and place of supply must be validated before invoice
              issue.
            </p>
          </>
        ) : null}
        {error ? <p role="alert">{error}</p> : null}
        {!allocation && visit.payments.length ? (
          <p role="alert">
            Review the actual recorded payment against this invoice after
            advance allocation. No tender has changed.
          </p>
        ) : null}
      </div>
      <footer className="tf-order-checkout-footer">
        <strong>
          {model?.count || 0} pcs · proposed {money(totals.net)}
        </strong>
        <Button
          variant="primary"
          disabled={disabled}
          onClick={() => (needsTaxReview ? onMissingTax() : setReview(true))}
        >
          Review invoice
        </Button>
        <small>{note}</small>
      </footer>
      {review && model && checked ? (
        <div
          className="tf-order-invoice-review"
          data-figma-node={
            model.kind === "combined"
              ? "2470:8869"
              : model.kind === "remaining"
                ? "2470:9401"
                : "2470:9135"
          }
        >
          <Sheet
            title="Review invoice"
            paused={busy}
            onClose={() => setReview(false)}
            closeIconSrc="/approved/icons/fulfilment-close.svg"
          >
            <p className="tf-order-review-context">
              Retail · {checked.order.customer.name} · {checked.order.reference}
            </p>
            <div className="tf-order-review-items">
              <div>
                {model.groups.map((group) => (
                  <div key={group.key}>
                    <span>
                      {group.key === "ready" ? "Ready-made" : "Custom pieces"} ×
                      {group.quantity}
                    </span>
                    <strong>{money(group.amount)}</strong>
                  </div>
                ))}
              </div>
              <section>
                <strong>Invoice total</strong>
                <strong>{money(totals.net)}</strong>
              </section>
            </div>
            <aside className="tf-order-review-tax">
              <strong>Check tax and item availability</strong>
              <p>
                HSN/GST, selling location, exact barcodes and final quantities
                must validate before issue.
              </p>
            </aside>
            <div className="tf-order-review-payment">
              <strong>Payment on this invoice</strong>
              <p>
                {[
                  model.applied ? `Advance ${money(model.applied)}` : "",
                  ...visit.payments.map(
                    (payment) => `${payment.mode} ${money(payment.amount)}`,
                  ),
                ]
                  .filter(Boolean)
                  .join(" · ") || "No money received"}
                {allocation?.remaining
                  ? ` · ${money(allocation.remaining)} outstanding`
                  : ""}
              </p>
            </div>
            <p className="tf-order-review-note">
              {model.kind === "combined"
                ? `One invoice for all ${word(model.count)}. The physical handover still needs separate confirmation.`
                : model.kind === "remaining"
                  ? model.priorAllocation
                    ? `Prior ${model.priorAllocation.reference} and its ${money(model.priorAllocation.amount)} advance allocation remain unchanged.`
                    : `Prior ${model.priorReferences.join(" / ") || "invoices"} and their advance allocations remain unchanged.`
                  : `${model.remaining} ${model.remainingCustom ? "custom pieces" : "pieces"} stay uninvoiced. Advance ${money(Math.max(0, model.available - model.applied))} remains for ${model.remainingCustom ? "the second" : "a later"} invoice.`}
            </p>
            {needsTaxReview || (allocation?.remaining && !canCredit) ? (
              <p role="alert">
                Review actual tax details, or obtain the existing manager
                approval for this customer&apos;s outstanding amount.
              </p>
            ) : null}
            <Button
              variant="primary"
              disabled={reviewDisabled}
              onClick={onConfirm}
            >
              {busy ? "Recording…" : "Finalize invoice"}
            </Button>
          </Sheet>
        </div>
      ) : null}
      {children}
    </section>
  );
}
