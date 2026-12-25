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
import { Button, DirectoryRecord, TaskHeader, money } from "../ui";
import { FullScreenTask } from "../FullScreenTask";
import { CheckoutAdvance } from "./CheckoutAdvance";
import { loadCheckoutCredit } from "./CheckoutCredit";
import "./order-invoice-checkout.css";
function InvoiceValue({ label, value }: { label: string; value: string }) {
  return (
    <div className="tf-order-invoice-value">
      <span>{label}</span>
      <span>{value}</span>
    </div>
  );
}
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
  handNow,
  setHandNow,
  onChoosePieces,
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
  handNow: boolean;
  setHandNow: (now: boolean) => void;
  onChoosePieces: () => void;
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
          throw Error(body.error || "The Sales Order could not be opened");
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
  const orderContext = checked
    ? checked.order.reference + " · " + checked.order.customer.name
    : undefined;
  const combined = model?.kind === "combined";
  const currentFrame = combined
    ? "2957:29324"
    : model?.kind === "remaining"
      ? "2960:32563"
      : "2960:32301";
  const reviewFrame = combined
    ? "2957:29396"
    : model?.kind === "remaining"
      ? "2960:32619"
      : "2960:32357";
  const outstanding = allocation
    ? money(allocation.remaining)
    : "Review amounts";
  const paymentLabel = methods ? methods + " received" : "New payment";
  function itemRows(reviewing: boolean) {
    return model?.groups.map((group) => {
      const originalNames = [
        ...new Set(
          visit.document.lines
            .filter((line) =>
              checked?.order.lines.some(
                (source) =>
                  source.id === line.sourceSalesOrderLineId &&
                  source.kind === group.key,
              ),
            )
            .map((line) => line.name)
            .filter(Boolean),
        ),
      ];
      const title =
        group.key === "ready"
          ? combined && reviewing
            ? "Ready-made items"
            : "Ready-made pieces"
          : (model.kind === "remaining" ? "Finished " : "") +
            (originalNames.join(" + ") || "Custom pieces");
      const detail = reviewing
        ? group.quantity +
          (combined ? " pcs · exact barcodes" : " verified pieces")
        : combined
          ? group.description
          : group.quantity +
            " verified pieces · " +
            (location || "Location unavailable");
      return reviewing ? (
        <div className="sales-v3-held-source" key={group.key}>
          <strong>{title}</strong>
          <span>{money(group.amount)}</span>
          <small>{detail}</small>
        </div>
      ) : (
        <DirectoryRecord
          key={group.key}
          name={title}
          detail={detail}
          value={money(group.amount)}
          disabled={busy}
          label={`${title} · Choose pieces`}
          onClick={onChoosePieces}
        />
      );
    });
  }
  return (
    <section
      className="sales-v2-task tf-order-checkout"
      aria-label="Invoice checkout"
      data-figma-node={model ? currentFrame : undefined}
    >
      <TaskHeader
        title="Checkout"
        context={orderContext}
        backIcon="invoice"
        disabled={busy}
        onBack={onBack}
      />
      <div className="tf-order-checkout-scroll">
        {loading ? <p role="status">Opening the Sales Order…</p> : null}
        {sourceError ? (
          <div role="alert">
            <p>{sourceError}</p>
            <Button
              disabled={busy || loading}
              onClick={() => setAttempt((value) => value + 1)}
            >
              Try again
            </Button>
          </div>
        ) : null}
        {model && checked ? (
          <>
            {combined && (
              <>
                <header className="tf-order-checkout-source">
                  <strong>{checked.order.customer.name}</strong>
                  <small>
                    {String(visit.document.h.sale_type || "Retail")} ·{" "}
                    {location || "Location unavailable"}
                  </small>
                </header>
                <h2>Invoice items</h2>
              </>
            )}
            <div className="tf-order-checkout-groups">{itemRows(false)}</div>
            <InvoiceValue
              label={
                combined
                  ? "Total · GST " +
                    (visit.document.h.tax_inclusive ? "inclusive" : "exclusive")
                  : "Invoice total"
              }
              value={money(totals.net)}
            />
            <h2>{combined ? "Payment" : "Payment allocation"}</h2>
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
                  <InvoiceValue
                    label={
                      combined
                        ? "Order advance available"
                        : "Advance not yet used"
                    }
                    value={money(available)}
                  />
                  <Button
                    variant="navigation"
                    className="tf-order-advance-field"
                    disabled={advanceDisabled || (!available && !applied)}
                    onClick={open}
                  >
                    <small>Apply advance</small>
                    <span>{money(applied)}</span>
                  </Button>
                </div>
              )}
            />
            <Button
              variant="navigation"
              className="tf-order-checkout-new-payment"
              disabled={busy}
              onClick={onPayment}
            >
              <span>{paymentLabel}</span>
              <span>{money(payable)}</span>
            </Button>
            {!combined && (
              <InvoiceValue
                label="Advance remaining"
                value={money(Math.max(0, model.available - model.applied))}
              />
            )}
            <InvoiceValue label="Outstanding" value={outstanding} />
            <Button
              variant="navigation"
              className="tf-order-checkout-new-payment"
              disabled={busy}
              aria-pressed={handNow}
              onClick={() => setHandNow(!handNow)}
            >
              <span>Handover</span>
              <span>
                {handNow ? "Handing over now" : "Customer collects later"}
              </span>
            </Button>
            {model.alreadyApplied > 0 && (
              <details className="tf-order-invoice-history">
                <summary>Earlier advance allocation</summary>
                <p>
                  {money(model.alreadyApplied)} applied
                  {model.priorReferences.length
                    ? " to " + model.priorReferences.join(" / ")
                    : ""}
                  .
                </p>
              </details>
            )}
            {needsTaxReview && (
              <p className="tf-order-checkout-tax-note">
                Check GST, HSN and place of supply before issuing the invoice.
              </p>
            )}
            {!location && (
              <p role="alert">
                Go back to the order and choose the godown.
              </p>
            )}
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
          {model?.count || 0} pcs · {money(totals.net)}
        </strong>
        <Button
          variant="primary"
          disabled={disabled}
          onClick={() => (needsTaxReview ? onMissingTax() : setReview(true))}
        >
          Review invoice
        </Button>
      </footer>
      {review && model && checked ? (
        <FullScreenTask
          title="Review invoice"
          context={orderContext}
          node={reviewFrame}
          className="tf-order-invoice-review"
          onBack={() => setReview(false)}
          locked={busy}
          footer={
            <>
              <Button
                variant="primary"
                disabled={reviewDisabled}
                onClick={onConfirm}
              >
                {busy ? "Issuing…" : "Issue invoice"}
              </Button>
              <Button disabled={busy} onClick={() => setReview(false)}>
                Back
              </Button>
            </>
          }
        >
          {itemRows(true)}
          <InvoiceValue label="Invoice total" value={money(totals.net)} />
          <InvoiceValue label="Advance applied" value={money(model.applied)} />
          {visit.payments.map((payment) => (
            <InvoiceValue
              key={payment.id}
              label={payment.mode + " received"}
              value={money(payment.amount)}
            />
          ))}
          <InvoiceValue label="Outstanding" value={outstanding} />
          <p className="tf-order-review-note">
            {handNow
              ? `The pieces will be marked as handed over to ${checked.order.customer.name}.`
              : "The pieces stay here until the customer collects them."}
          </p>
          {(model.priorAllocation || model.remaining > 0) && (
            <details className="tf-order-invoice-history">
              <summary>Order balance</summary>
              {model.priorAllocation && (
                <p>
                  Prior {model.priorAllocation.reference} and its{" "}
                  {money(model.priorAllocation.amount)} advance allocation
                  remain unchanged.
                </p>
              )}
              {model.remaining > 0 && (
                <p>
                  {model.remaining}{" "}
                  {model.remainingCustom ? "custom pieces" : "pieces"} stay
                  uninvoiced. Advance{" "}
                  {money(Math.max(0, model.available - model.applied))} remains
                  for a later invoice.
                </p>
              )}
            </details>
          )}
          {needsTaxReview || (allocation?.remaining && !canCredit) ? (
            <p role="alert">
              Review tax details or obtain manager approval for the outstanding
              amount.
            </p>
          ) : null}
          {error && <p role="alert">{error}</p>}
        </FullScreenTask>
      ) : null}
      {children}
    </section>
  );
}
