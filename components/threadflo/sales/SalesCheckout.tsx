"use client";
import { variantLabel } from "@/lib/threadflo/sales-variant";
import { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { TaskHeader, Button, Sheet, money } from "../ui";
import "./checkout-standard.css";
import { InvoiceReview } from "./InvoiceReview";
import {
  paymentAllocation,
  visitTotals,
  type SalesVisit,
} from "@/lib/threadflo/sales-visit";
import { number, type VoucherLine } from "@/lib/threadflo/voucher-config";
import { groupCartLines, checkoutItemTotals } from "@/lib/threadflo/sales-cart";
import { useAuth } from "@/lib/auth";
import {
  CheckoutRateEditor,
  CheckoutAdjustments,
  CheckoutPaymentBreakdown,
} from "./SalesCheckoutEditors";
import { CheckoutCredit, type CreditCheckoutState } from "./CheckoutCredit";
import { StoreCreditInvoiceReview } from "./StoreCreditInvoiceReview";
import { CheckoutAdvance } from "./CheckoutAdvance";
import { ServiceInvoiceCheckout } from "./ServiceInvoiceCheckout";
import { SalesCheckoutRecovery } from "./SalesCheckoutRecovery";
import {
  applyCheckoutRecoveryChoice,
  checkoutRecoveryBasis,
  checkoutStockDisplayKey,
} from "@/lib/threadflo/sales-checkout-stock-recovery";
import { invoiceDate } from "@/lib/threadflo/sales-invoice-display";
import { FulfilmentStockConflict } from "./FulfilmentStockConflict";
import { SalesInvoiceSafeguard } from "./SalesInvoiceSafeguard";
import { OrderInvoiceCheckout } from "./OrderInvoiceCheckout";
import { orderCheckoutSourceId } from "@/lib/threadflo/order-checkout-presentation";

export function SalesCheckout({
  visit,
  busy,
  location,
  locations,
  credit,
  needsTaxReview,
  error,
  uncertain,
  pendingAction = null,
  reconciliation = "unchecked",
  confirmationRejected = false,
  update,
  onBack,
  onCustomer,
  onCart,
  onLocation,
  onTax,
  onPiece,
  onChannel,
  onConfirm,
  handNow = true,
  setHandNow = () => {},
  onChoosePieces = () => {},
  onReconcile,
  onAcknowledgeKnownFailure,
  onRetry,
  onKeepDraft,
  onStockReviewed,
}: {
  visit: SalesVisit;
  busy: boolean;
  location: string;
  locations: { id: string; name: string }[];
  credit: number;
  needsTaxReview: boolean;
  error: string;
  uncertain: boolean;
  pendingAction?: string | null;
  reconciliation?: "unchecked" | "not_found" | "unavailable";
  confirmationRejected?: boolean;
  update: (fn: (v: SalesVisit) => void) => void;
  onBack: () => void;
  onCustomer: () => void;
  onCart: () => void;
  onLocation: () => void;
  onCharges: () => void;
  onTax: () => void;
  onPiece: (id: string) => void;
  onChannel: (channel: string) => void;
  onConfirm: () => void;
  handNow?: boolean;
  setHandNow?: (now: boolean) => void;
  onChoosePieces?: () => void;
  onReconcile: () => void | Promise<unknown>;
  onAcknowledgeKnownFailure: () => boolean;
  onRetry: () => void | Promise<unknown>;
  onKeepDraft: () => void | Promise<boolean>;
  onStockReviewed?: (displayKey: string) => void;
}) {
  const [host, setHost] = useState<Element | null>(null),
    [review, setReview] = useState(false),
    [split, setSplit] = useState(false),
    [editor, setEditor] = useState<"charges" | null>(null),
    [rateLines, setRateLines] = useState<VoucherLine[] | null>(null),
    [exception, setException] = useState<"stock" | "tax" | null>(null),
    [creditState, setCreditState] = useState<CreditCheckoutState | null>(null);
  const [taxReviewedBasis, setTaxReviewedBasis] = useState("");
  const [stockReviewedVisit, setStockReviewedVisit] = useState("");
  const [retryingOriginal, setRetryingOriginal] = useState(false);
  const [completeOrderCheckout, setCompleteOrderCheckout] = useState("");
  const orderCheckoutKey = `${visit.id}:${String(visit.document.h.company_entity_id)}:${String(visit.document.h.party || "")}`;
  const showCompleteOrderCheckout = useCallback(
    () => setCompleteOrderCheckout(orderCheckoutKey),
    [orderCheckoutKey],
  );
  const originalConfirmation =
    uncertain && (pendingAction === "confirm" || pendingAction === "exchange");
  const verifiedOriginal =
    originalConfirmation && reconciliation === "not_found";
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
  const auth = useAuth(),
    canOverride = ["owner", "admin", "manager"].includes(auth.user?.role || ""),
    groups = useMemo(
      () => groupCartLines(visit.document.lines),
      [visit.document.lines],
    );
  useEffect(() => {
    setHost(document.querySelector(".tf-app"));
  }, []);
  // A lost write response must expose the durable original operation recovery,
  // even while useSalesVisit deliberately keeps editing locked.
  useEffect(() => {
    if (uncertain || error) setReview(false);
  }, [uncertain, error]);
  useEffect(() => {
    if (
      error &&
      !uncertain &&
      /stock changed|insufficient_stock|select its exact available|this piece changed|variant_changed|recorded colour changed|exact_order_piece_changed|order_piece_reserved_elsewhere|selected_piece_unavailable|piece_revision_changed|held_lot_balance_changed|invoice_would_leave_excess_reservations/i.test(
        error,
      )
    )
      setException("stock");
  }, [error, uncertain]);
  const totals = visitTotals(visit),
    items = checkoutItemTotals(visit),
    quantity = visit.document.lines.reduce((n, l) => n + number(l.qty), 0);
  let allocation: ReturnType<typeof paymentAllocation> | undefined;
  try {
    allocation = paymentAllocation(
      visit.payments,
      Math.max(0, totals.net - credit),
    );
  } catch {}
  const unresolved = visit.document.lines.find(
    (l) => l.pid && !l.serviceOnly && !l.stockId,
  );
  const pendingPrice = visit.document.lines.find((l) => l.priceKnown === false);
  const customer = String(visit.document.h.customer_name || "Walk-in"),
    wholesale = visit.document.h.sale_type === "Wholesale";
  // SC10–13 cover the simple retail credit path. Keep the existing complete
  // review for advances, exchange, split methods and bill/line adjustments, so
  // a compact native sheet never hides part of the financial reconciliation.
  const nativeCredit = Boolean(
    !wholesale &&
    !visit.exchange &&
    !visit.document.h.apply_return_credit &&
    !visit.advanceAllocations?.length &&
    groups.length === 1 &&
    visit.payments.length <= 1 &&
    visit.document.h.tax_inclusive &&
    !visit.document.lines.some(
      (line) => line.serviceOnly || number(line.disc),
    ) &&
    !["discount_ch", "freight", "packing", "other_ch"].some((key) =>
      number(visit.document.h[key]),
    ) &&
    creditState &&
    creditState.entity === String(visit.document.h.company_entity_id) &&
    creditState.customer === String(visit.document.h.party || "") &&
    ((creditState.available ?? 0) > 0 ||
      creditState.applied > 0 ||
      creditState.unavailable),
  );
  const standardCheckout =
    !nativeCredit &&
    !verifiedOriginal &&
    !visit.exchange &&
    !credit &&
    !visit.document.h.apply_return_credit &&
    !visit.advanceAllocations?.length &&
    !orderCheckoutSourceId(visit) &&
    !visit.document.lines.some((line) => line.serviceOnly);
  const customerContact = visit.document.h.mobile
    ? `Phone · •••• ${String(visit.document.h.mobile).slice(-4)}`
    : visit.document.h.party
      ? "Customer selected"
      : "Guest sale · no customer selected";
  const billingSaved =
    wholesale &&
    Boolean(
      visit.document.h.recipient_gstin || visit.document.h.recipient_address,
    );
  function method(mode: SalesVisit["payments"][number]["mode"]) {
    update((v) => {
      v.payments = [
        {
          id: crypto.randomUUID(),
          mode,
          amount: Math.max(0, totals.net - credit),
        },
      ];
    });
    setSplit(false);
  }
  if (!host) return null;
  if (originalConfirmation && !verifiedOriginal)
    return createPortal(
      <SalesInvoiceSafeguard
        visit={visit}
        error={error}
        unavailable={reconciliation === "unavailable" || confirmationRejected}
        onBack={onBack}
        onCheck={onReconcile}
      />,
      host,
    );
  const sourceOrders = [
    ...new Set(
      visit.document.lines
        .map((l) => String(l.sourceSalesOrderId || ""))
        .filter(Boolean),
    ),
  ];
  if (
    exception === "stock" &&
    !uncertain &&
    sourceOrders.length === 1 &&
    visit.document.lines.every((l) => l.sourceSalesOrderId === sourceOrders[0])
  )
    return createPortal(
      <FulfilmentStockConflict
        entity={String(visit.document.h.company_entity_id)}
        orderId={sourceOrders[0]}
        expectedRevision={Number(
          visit.document.lines[0].sourceSalesOrderRevision,
        )}
        original={visit.document.lines.map((l) => ({
          id: String(l.stockId),
          lineId: String(l.sourceSalesOrderLineId),
          quantity: number(l.qty),
          barcode: String(l.stockBarcode || "") || null,
          revision: Number(l.stockRevision || 0),
          name: l.name,
          colour: String(l.pieceColour || ""),
          size: String(l.pieceSize || ""),
          unit: typeof l.unit === "string" ? l.unit : "",
          rate: number(l.rate),
        }))}
        mode="invoice"
        back={() => setException(null)}
        resume={(_fresh, selection) => {
          if (!onAcknowledgeKnownFailure()) return;
          setException(null);
          const changed = visit.document.lines.find(
            (l) => !selection[String(l.stockId)],
          );
          onPiece((changed || visit.document.lines[0]).id);
        }}
      />,
      host,
    );
  if (exception)
    return createPortal(
      <SalesCheckoutRecovery
        kind={exception}
        keepDraft={onKeepDraft}
        visit={visit}
        location={location}
        locations={locations}
        busy={busy}
        error={error}
        back={() => setException(null)}
        cart={() => {
          setException(null);
          onCart();
        }}
        tax={onTax}
        changeLocation={() => {
          setException(null);
          onLocation();
        }}
        choosePiece={(id) => {
          setException(null);
          onPiece(id);
        }}
        continueStock={(basis, group, choices) => {
          if (
            uncertain ||
            busy ||
            checkoutRecoveryBasis(visit) !== basis ||
            !onAcknowledgeKnownFailure()
          )
            return false;
          const next = applyCheckoutRecoveryChoice(
            visit.document.lines,
            group,
            choices,
          );
          update((v) => {
            if (checkoutRecoveryBasis(v) === basis) v.document.lines = next;
          });
          setStockReviewedVisit(visit.id);
          onStockReviewed?.(checkoutStockDisplayKey(visit, next));
          setException(null);
          setReview(false);
          return true;
        }}
        reviewTax={() => {
          if (!needsTaxReview) {
            setTaxReviewedBasis(JSON.stringify(visit.document));
            setException(null);
            setReview(true);
          }
        }}
      />,
      host,
    );
  if (visit.document.lines.length === 1 && visit.document.lines[0].serviceOnly)
    return createPortal(
      <ServiceInvoiceCheckout
        visit={visit}
        busy={busy}
        needsTaxReview={needsTaxReview}
        error={error}
        uncertain={uncertain}
        update={update}
        onBack={onBack}
        onTax={onTax}
        onConfirm={onConfirm}
        onReconcile={onReconcile}
        onRetry={onRetry}
        verifiedOriginal={verifiedOriginal}
      />,
      host,
    );
  if (
    !uncertain &&
    completeOrderCheckout !== orderCheckoutKey &&
    orderCheckoutSourceId(visit)
  )
    return createPortal(
      <OrderInvoiceCheckout
        visit={visit}
        location={location}
        busy={busy}
        error={error}
        credit={credit}
        canCredit={Boolean(visit.document.h.party) && canOverride}
        needsTaxReview={needsTaxReview}
        update={update}
        onBack={onBack}
        onPayment={() => setSplit(true)}
        onMissingTax={() => setException("tax")}
        onConfirm={onConfirm}
        onComplexCredit={showCompleteOrderCheckout}
        review={review}
        setReview={setReview}
        handNow={handNow}
        setHandNow={setHandNow}
        onChoosePieces={onChoosePieces}
      >
        {split ? (
          <CheckoutPaymentBreakdown
            visit={visit}
            credit={credit}
            busy={busy}
            update={update}
            close={() => setSplit(false)}
          />
        ) : null}
      </OrderInvoiceCheckout>,
      host,
    );
  return createPortal(
    <section
      className={`sales-v2-task sales-v2-checkout${wholesale ? " sales-v2-wholesale-checkout" : ""}${nativeCredit ? " tf-store-credit-checkout" : ""}`}
      data-standard={standardCheckout || nativeCredit || undefined}
      aria-label="Invoice checkout"
      data-figma-node={
        nativeCredit
          ? credit > 0
            ? "2959:30954"
            : "2959:30892"
          : verifiedOriginal
            ? "2548:13739"
            : wholesale
              ? "2455:7611"
              : "2455:7457"
      }
    >
      <TaskHeader
        title="Checkout"
        context={nativeCredit ? customer + " · Retail" : undefined}
        action={
          nativeCredit ? (
            <details className="credit-checkout-options">
              <summary aria-label="Checkout options">•••</summary>
              <div>
                <Button disabled={busy} onClick={onCustomer}>
                  Change customer
                </Button>
                <Button disabled={busy} onClick={onCart}>
                  Edit cart
                </Button>
                <Button disabled={busy} onClick={() => onChannel("Wholesale")}>
                  Switch to wholesale
                </Button>
                <Button disabled={busy} onClick={() => setSplit(true)}>
                  Edit payment
                </Button>
              </div>
            </details>
          ) : undefined
        }
        onBack={onBack}
        backIcon="invoice"
        disabled={busy}
      />
      <div className="sales-v2-checkout-scroll">
        {!nativeCredit && (
          <>
            <div
              className="sales-v2-channel"
              role="group"
              aria-label="Sale channel"
            >
              {["Retail", "Wholesale"].map((channel) => (
                <button
                  key={channel}
                  aria-pressed={
                    String(visit.document.h.sale_type || "Retail") === channel
                  }
                  disabled={busy}
                  onClick={() => onChannel(channel)}
                >
                  {channel}
                </button>
              ))}
            </div>
            {standardCheckout ? (
              <button
                className="checkout-customer-row"
                aria-label={`Change customer · ${customer}`}
                onClick={onCustomer}
                disabled={busy}
              >
                <span>
                  <strong>{customer}</strong>
                  <small>
                    {customerContact}
                    {billingSaved && " · Billing saved"}
                  </small>
                </span>
                <img
                  src="/approved/icons/people-chevron.svg"
                  width="16"
                  height="16"
                  alt=""
                />
              </button>
            ) : (
              <>
                <div className="sales-v2-section-title">
                  <h2>Customer</h2>
                  <button onClick={onCustomer} disabled={busy}>
                    Change
                  </button>
                </div>
                <div className="sales-v2-customer-record">
                  <strong>{customer}</strong>
                  <small>
                    {visit.document.h.mobile
                      ? `Phone · •••• ${String(visit.document.h.mobile).slice(-4)}`
                      : visit.document.h.party
                        ? "Customer selected"
                        : "Guest sale · no customer selected"}
                  </small>
                  {wholesale ? (
                    <small>
                      GSTIN / billing details saved in Customer Master
                    </small>
                  ) : null}
                </div>
              </>
            )}
            <div className="sales-v2-section-title">
              <h2>
                {standardCheckout
                  ? "Items"
                  : `Items · ${quantity} ${quantity === 1 ? "piece" : "pieces"}`}
              </h2>
              <button onClick={onCart} disabled={busy}>
                Edit cart
              </button>
            </div>
          </>
        )}
        <div className="sales-v2-checkout-items">
          {groups.map((lines) => {
            const line = lines[0],
              qty = lines.reduce((n, l) => n + number(l.qty), 0);
            return (
              <button
                className="sales-v2-checkout-line"
                key={line.id}
                disabled={busy}
                onClick={() => setRateLines(lines)}
              >
                <span>
                  <strong>{line.name}</strong>
                  <small>
                    {[
                      [line.pieceColour, line.pieceSize]
                        .filter(Boolean)
                        .join(" / ") || variantLabel(line.variant),
                      line.priceKnown === false
                        ? "Price pending"
                        : `${qty} × ${money(number(line.rate))}`,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </small>
                </span>
                <b>
                  {line.priceKnown === false
                    ? "Price pending"
                    : money(
                        lines.reduce(
                          (n, l) =>
                            n +
                            (items.lines.find((t) => t.id === l.id)?.amount ||
                              0),
                          0,
                        ),
                      )}
                </b>
              </button>
            );
          })}
        </div>
        <button
          className="sales-v2-inline-row sales-v2-source-location"
          onClick={onLocation}
          disabled={busy}
        >
          {nativeCredit ? (
            <>
              <strong>{location || "Choose godown"}</strong>
              <span aria-hidden="true">⌄</span>
            </>
          ) : standardCheckout ? (
            <>
              <small>Selling from</small>
              <strong>{location || "Choose godown"}</strong>
              <span aria-hidden="true">⌄</span>
            </>
          ) : (
            <>
              <span>Selling from {location || "Choose godown"}</span>
              <span>Change</span>
            </>
          )}
        </button>
        {nativeCredit ? (
          <button
            className="checkout-bill-row"
            onClick={() => setEditor("charges")}
            disabled={busy}
          >
            <span>Total · GST inclusive</span>
            <span>{money(totals.net)}</span>
          </button>
        ) : standardCheckout ? (
          <button
            className="checkout-bill-row"
            disabled={busy}
            onClick={() => setEditor("charges")}
            aria-label={`Bill · GST ${visit.document.h.tax_inclusive ? "inclusive" : "exclusive"} · ${money(totals.net)} · Bill discount, charges and tax breakdown`}
          >
            <span>
              <strong>
                Bill · GST{" "}
                {visit.document.h.tax_inclusive ? "inclusive" : "exclusive"}
              </strong>
              <small>Discounts / charges · tax breakdown</small>
            </span>
            <span>
              {money(totals.net)} <span aria-hidden="true">›</span>
            </span>
          </button>
        ) : wholesale ? (
          <div className="sales-v2-wholesale-total" data-figma-node="2455:7650">
            <div>
              <span>
                Items (GST{" "}
                {visit.document.h.tax_inclusive ? "inclusive" : "exclusive"})
              </span>
              <b>{money(items.items)}</b>
            </div>
            <button onClick={() => setEditor("charges")} disabled={busy}>
              <span>Bill discount</span>
              <b>−{money(number(visit.document.h.discount_ch))}</b>
            </button>
            <div>
              <strong>Total</strong>
              <strong>{money(totals.net)}</strong>
            </div>
            <button onClick={onTax} disabled={busy}>
              GST {visit.document.h.tax_inclusive ? "included" : "details"} ·
              View tax breakdown ›
            </button>
          </div>
        ) : (
          <button
            className="sales-v2-checkout-line sales-v2-price-row"
            onClick={() => setEditor("charges")}
            disabled={busy}
          >
            <span>
              <strong>Items · {money(items.items)}</strong>
              <small>
                Discount{" "}
                {number(visit.document.h.discount_ch)
                  ? money(number(visit.document.h.discount_ch))
                  : "—"}{" "}
                · GST{" "}
                {visit.document.h.tax_inclusive ? "inclusive" : "exclusive"}
              </small>
            </span>
            <span>Edit</span>
          </button>
        )}
        {nativeCredit ? (
          <h2 className="sales-v2-payment-title">Payment</h2>
        ) : standardCheckout && wholesale ? (
          <>
            <div className="sales-v2-section-title">
              <h2>Payment</h2>
              <button
                disabled={busy}
                aria-label="Edit payment"
                onClick={() => setSplit(true)}
              >
                Edit
              </button>
            </div>
            <div className="checkout-payment-lines">
              {visit.payments.length ? (
                visit.payments.map((payment) => (
                  <div key={payment.id}>
                    <span>
                      {payment.mode === "Bank transfer" ? "Bank" : payment.mode}
                    </span>
                    <span>{money(payment.amount)}</span>
                  </div>
                ))
              ) : (
                <div>
                  <span>Received</span>
                  <span>{money(0)}</span>
                </div>
              )}
              {allocation && allocation.remaining > 0 && (
                <div>
                  <span>
                    Outstanding
                    {visit.document.h.due_date
                      ? " · " + invoiceDate(visit.document.h.due_date).replace(/ \d{4}$/, "")
                      : ""}
                  </span>
                  <span>{money(allocation.remaining)}</span>
                </div>
              )}
            </div>
          </>
        ) : (
          <>
            <h2 className="sales-v2-payment-title">Payment</h2>
            {wholesale ? (
              <button
                className="sales-v2-wholesale-payment"
                data-credit-only={
                  allocation &&
                  allocation.paid === 0 &&
                  allocation.remaining > 0
                    ? "true"
                    : undefined
                }
                onClick={() => setSplit(true)}
                disabled={busy}
                data-figma-node="2455:7663"
              >
                <span>
                  <strong>
                    {allocation?.paid ? (
                      <>
                        Received {money(allocation.paid)} · Credit{" "}
                        {money(allocation.remaining)}
                      </>
                    ) : (
                      <>
                        On credit · {money(allocation?.remaining || 0)}{" "}
                        outstanding
                      </>
                    )}
                  </strong>
                  {allocation?.paid ? <span>Edit ›</span> : null}
                </span>
                <small>
                  {visit.payments
                    .map(
                      (p) =>
                        `${p.mode === "Bank transfer" ? "Bank" : p.mode} ${money(p.amount)}`,
                    )
                    .join(" + ") ||
                    (visit.document.h.due_date
                      ? `Due ${invoiceDate(visit.document.h.due_date)}`
                      : "No money received")}
                  {visit.payments.length && visit.document.h.due_date
                    ? ` · Due ${invoiceDate(visit.document.h.due_date)}`
                    : ""}
                </small>
              </button>
            ) : (
              <div className="sales-v2-payment">
                <div
                  className="sales-v2-payment-methods"
                  role="group"
                  aria-label="Payment method"
                >
                  {(["UPI", "Cash", "Bank transfer"] as const).map((mode) => (
                    <button
                      key={mode}
                      disabled={busy}
                      aria-pressed={
                        (visit.payments.length === 1 &&
                          visit.payments[0].mode === mode) ||
                        (nativeCredit &&
                          !visit.payments.length &&
                          mode === "UPI")
                      }
                      onClick={() => method(mode)}
                    >
                      {mode === "Bank transfer" ? "Bank" : mode}
                    </button>
                  ))}
                </div>
                <div className="sales-v2-inline-row">
                  <strong>
                    {nativeCredit && !visit.payments.length
                      ? `To collect · ${money(Math.max(0, totals.net - credit))}`
                      : standardCheckout && visit.payments.length === 1
                        ? `Received · ${visit.payments[0].mode === "Bank transfer" ? "Bank" : visit.payments[0].mode}`
                        : `Received · ${money(allocation?.paid || 0)}`}
                  </strong>
                  {standardCheckout && visit.payments.length === 1 && (
                    <span>{money(allocation?.paid || 0)}</span>
                  )}
                  {!nativeCredit && !standardCheckout ? (
                    <button disabled={busy} onClick={() => setSplit(!split)}>
                      Split payment or credit ›
                    </button>
                  ) : null}
                </div>
                {standardCheckout && (
                  <button
                    className="checkout-split-action"
                    disabled={busy}
                    onClick={() => setSplit(!split)}
                  >
                    Split payment or credit
                  </button>
                )}
                {split ? (
                  <div className="sales-v2-split">
                    {visit.payments.map((payment, i) => (
                      <div className="sales-v2-payment-input" key={payment.id}>
                        <select
                          aria-label={`Payment method ${i + 1}`}
                          disabled={busy}
                          value={payment.mode}
                          onChange={(e) =>
                            update((v) => {
                              v.payments[i].mode = e.target
                                .value as typeof payment.mode;
                            })
                          }
                        >
                          {["Cash", "UPI", "Bank transfer", "Card"].map((m) => (
                            <option key={m}>{m}</option>
                          ))}
                        </select>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          inputMode="decimal"
                          aria-label={`Amount received ${i + 1}`}
                          disabled={busy}
                          value={payment.amount}
                          onChange={(e) =>
                            update((v) => {
                              v.payments[i].amount = Number(e.target.value);
                            })
                          }
                        />
                        <button
                          className="sales-v2-text"
                          aria-label={`Remove payment ${i + 1}`}
                          onClick={() =>
                            update((v) => {
                              v.payments.splice(i, 1);
                            })
                          }
                          disabled={busy}
                        >
                          Remove
                        </button>
                      </div>
                    ))}
                    <Button
                      variant="navigation"
                      disabled={busy || visit.payments.length >= 4}
                      onClick={() =>
                        update((v) => {
                          v.payments.push({
                            id: crypto.randomUUID(),
                            mode: "Cash",
                            amount: allocation?.remaining || 0,
                          });
                        })
                      }
                    >
                      Add receipt
                    </Button>
                    <Button
                      variant="navigation"
                      disabled={busy}
                      onClick={() =>
                        update((v) => {
                          v.payments = [];
                        })
                      }
                    >
                      Fully on credit
                    </Button>
                    <small>Only enter money actually received.</small>
                  </div>
                ) : null}
              </div>
            )}
            {credit > 0 && !nativeCredit ? (
              <div className="sales-v2-inline-row">
                <span>Customer credit applied</span>
                <strong>{money(credit)}</strong>
              </div>
            ) : null}
          </>
        )}
        <CheckoutCredit
          visit={visit}
          total={
            totals.net -
            (visit.advanceAllocations || []).reduce((n, a) => n + a.amount, 0)
          }
          busy={busy}
          update={update}
          compact={nativeCredit}
          onState={setCreditState}
        />
        {nativeCredit && (
          <>
            {(!credit || !visit.payments.length) && (
              <div
                className="sales-v2-payment-methods"
                role="group"
                aria-label="Payment method"
              >
                {(["UPI", "Cash", "Bank transfer"] as const).map((mode) => (
                  <button
                    key={mode}
                    disabled={busy}
                    aria-pressed={(visit.payments[0]?.mode || "UPI") === mode}
                    onClick={() => method(mode)}
                  >
                    {mode === "Bank transfer" ? "Bank" : mode}
                  </button>
                ))}
              </div>
            )}
            {visit.payments.length > 0 && (
              <button
                className="checkout-bill-row"
                onClick={() => setSplit(true)}
                disabled={busy}
              >
                <span>
                  {visit.payments[0].mode === "Bank transfer"
                    ? "Bank"
                    : visit.payments[0].mode}{" "}
                  received
                </span>
                <span>{money(visit.payments[0].amount)}</span>
              </button>
            )}
            {allocation && (
              <div className="tf-review-value">
                <span>
                  {visit.payments.length ? "Outstanding" : "To collect"}
                </span>
                <span>{money(allocation.remaining)}</span>
              </div>
            )}
          </>
        )}
        <CheckoutAdvance
          visit={visit}
          total={totals.net}
          busy={busy}
          update={update}
        />
        {!allocation && visit.payments.length ? (
          <p role="alert" className="sales-v2-warning">
            Review the recorded payment against the amount due after credit.
            Credit has not changed the money you recorded as received.
          </p>
        ) : null}
        {allocation &&
        allocation.remaining > 0 &&
        (!visit.document.h.party || !canOverride) ? (
          <p className="sales-v2-caption">
            Outstanding {money(allocation.remaining)} · identified customer and
            manager approval required.
          </p>
        ) : null}
        {needsTaxReview ? (
          <button className="sales-v2-warning" onClick={onTax}>
            Review configured HSN, rate and place of supply before issue.
          </button>
        ) : null}
        {unresolved ? (
          <button
            className="sales-v2-warning"
            onClick={() => onPiece(unresolved.id)}
          >
            Select exact piece · {unresolved.name}
          </button>
        ) : null}
        {pendingPrice ? (
          <button
            className="sales-v2-warning"
            onClick={() =>
              setRateLines(
                groups.find((lines) =>
                  lines.some((l) => l.id === pendingPrice.id),
                ) || [pendingPrice],
              )
            }
          >
            Price pending · {pendingPrice.name}
            {canOverride
              ? " · Set invoice price"
              : " · Manager review required"}
          </button>
        ) : null}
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
      <footer className="sales-v2-checkout-footer">
        <strong>
          {quantity} {!wholesale && quantity === 1 ? "pc" : "pcs"} ·{" "}
          {pendingPrice ? "Price pending" : money(totals.net)}
        </strong>
        <Button
          variant="primary"
          disabled={
            reviewBusy ||
            !quantity ||
            !allocation ||
            !location ||
            Boolean(unresolved) ||
            Boolean(pendingPrice)
          }
          onClick={() =>
            needsTaxReview ? setException("tax") : setReview(true)
          }
        >
          Review invoice
        </Button>
        {!nativeCredit &&
          (!standardCheckout || stockReviewedVisit === visit.id) && (
            <small>
              {verifiedOriginal
                ? "Original request verified · retry with same ID"
                : nativeCredit && creditState
                  ? creditState.applied > 0
                    ? `${money(creditState.applied)} credit${allocation?.paid ? " + " + money(allocation.paid) + " " + visit.payments.map((p) => (p.mode === "Bank transfer" ? "Bank" : p.mode)).join(" + ") : ""}`
                    : `${money(creditState.available || 0)} credit can be applied`
                  : wholesale
                    ? allocation?.paid
                      ? `${money(allocation.paid)} received · ${money(allocation.remaining)} outstanding`
                      : `No payment received · ${money(allocation?.remaining || 0)} due`
                    : visit.payments.length
                      ? visit.payments
                          .map((p) => `${p.mode} · ${money(p.amount)}`)
                          .join(" + ")
                      : "No money received"}
              {!verifiedOriginal &&
              !nativeCredit &&
              !wholesale &&
              allocation?.remaining
                ? ` · ${money(allocation.remaining)} outstanding`
                : !verifiedOriginal && !nativeCredit && !wholesale && credit > 0
                  ? " · balance settled with credit"
                  : verifiedOriginal || wholesale || nativeCredit
                    ? ""
                    : stockReviewedVisit === visit.id
                      ? " · actual receipt"
                      : " · full receipt"}
            </small>
          )}
      </footer>
      {(wholesale || nativeCredit) && split ? (
        <CheckoutPaymentBreakdown
          visit={visit}
          credit={credit}
          busy={busy}
          update={update}
          close={() => setSplit(false)}
        />
      ) : null}
      {rateLines ? (
        <CheckoutRateEditor
          visit={visit}
          lines={rateLines}
          busy={busy}
          canOverride={canOverride}
          update={update}
          close={() => setRateLines(null)}
        />
      ) : null}
      {editor === "charges" ? (
        <CheckoutAdjustments
          visit={visit}
          busy={busy}
          canOverride={canOverride}
          openTax={
            standardCheckout
              ? () => {
                  setEditor(null);
                  onTax();
                }
              : undefined
          }
          update={update}
          close={() => setEditor(null)}
        />
      ) : null}
      {review && nativeCredit && creditState ? (
        <StoreCreditInvoiceReview
          visit={visit}
          location={location}
          creditState={creditState}
          busy={reviewBusy}
          needsTaxReview={needsTaxReview}
          onClose={() => setReview(false)}
          onConfirm={() => void confirmReviewed()}
        />
      ) : review ? (
        <InvoiceReview
          checkout
          visit={visit}
          location={location}
          credit={credit}
          busy={reviewBusy}
          needsTaxReview={needsTaxReview}
          taxVerified={taxReviewedBasis === JSON.stringify(visit.document)}
          back={() => setReview(false)}
          confirm={() => void confirmReviewed()}
        />
      ) : null}
    </section>,
    host,
  );
}
