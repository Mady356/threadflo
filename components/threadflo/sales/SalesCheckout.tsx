"use client";
import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { TaskHeader, Button, Sheet, money } from "../ui";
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
import { CheckoutCredit } from "./CheckoutCredit";
import { CheckoutAdvance } from "./CheckoutAdvance";
import { ServiceInvoiceCheckout } from "./ServiceInvoiceCheckout";
import { SalesCheckoutException } from "./SalesCheckoutException";
import { invoiceDate } from "@/lib/threadflo/sales-invoice-display";

export function SalesCheckout({
  visit,
  busy,
  location,
  locations,
  credit,
  needsTaxReview,
  error,
  uncertain,
  update,
  onBack,
  onCustomer,
  onCart,
  onLocation,
  onTax,
  onPiece,
  onChannel,
  onConfirm,
  onReconcile,
  onRetry,
  onKeepDraft,
}: {
  visit: SalesVisit;
  busy: boolean;
  location: string;
  locations: { id: string; name: string }[];
  credit: number;
  needsTaxReview: boolean;
  error: string;
  uncertain: boolean;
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
  onReconcile: () => void;
  onRetry: () => void;
  onKeepDraft: () => void;
}) {
  const [host, setHost] = useState<Element | null>(null),
    [review, setReview] = useState(false),
    [split, setSplit] = useState(false),
    [editor, setEditor] = useState<"charges" | null>(null),
    [rateLines, setRateLines] = useState<VoucherLine[] | null>(null),
    [exception, setException] = useState<"stock" | "tax" | null>(null);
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
      /stock changed|insufficient_stock|select its exact available|this piece changed|variant_changed|recorded colour changed/i.test(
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
  if (exception)
    return createPortal(
      <SalesCheckoutException
        kind={exception}
        visit={visit}
        location={location}
        locations={locations}
        busy={busy}
        error={error}
        back={() => setException(null)}
        edit={() => {
          setException(null);
          exception === "tax" ? onTax() : onCart();
        }}
        keepDraft={onKeepDraft}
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
      />,
      host,
    );
  return createPortal(
    <section
      className={`sales-v2-task sales-v2-checkout${wholesale ? " sales-v2-wholesale-checkout" : ""}`}
      aria-label="Invoice checkout"
      data-figma-node={wholesale ? "2455:7611" : "2455:7457"}
    >
      <TaskHeader
        title="Checkout"
        onBack={onBack}
        backIcon="invoice"
        disabled={busy}
      />
      <div className="sales-v2-checkout-scroll">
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
            <small>GSTIN / billing details saved in Customer Master</small>
          ) : null}
        </div>
        <div className="sales-v2-section-title">
          <h2>
            Items · {quantity} {quantity === 1 ? "piece" : "pieces"}
          </h2>
          <button onClick={onCart} disabled={busy}>
            Edit cart
          </button>
        </div>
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
                      line.pieceColour || line.variant,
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
          <span>Selling from {location || "Choose godown"}</span>
          <span>Change</span>
        </button>
        {wholesale ? (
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
        <h2 className="sales-v2-payment-title">Payment</h2>
        {wholesale ? (
          <button
            className="sales-v2-wholesale-payment"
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
                    On credit · {money(allocation?.remaining || 0)} outstanding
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
                    visit.payments.length === 1 &&
                    visit.payments[0].mode === mode
                  }
                  onClick={() => method(mode)}
                >
                  {mode === "Bank transfer" ? "Bank" : mode}
                </button>
              ))}
            </div>
            <div className="sales-v2-inline-row">
              <strong>Received · {money(allocation?.paid || 0)}</strong>
              <button disabled={busy} onClick={() => setSplit(!split)}>
                Split / credit ›
              </button>
            </div>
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
        {credit > 0 ? (
          <div className="sales-v2-inline-row">
            <span>Customer credit applied</span>
            <strong>{money(credit)}</strong>
          </div>
        ) : null}
        <CheckoutCredit
          visit={visit}
          total={
            totals.net -
            (visit.advanceAllocations || []).reduce((n, a) => n + a.amount, 0)
          }
          busy={busy}
          update={update}
        />
        <CheckoutAdvance
          visit={visit}
          total={totals.net}
          busy={busy}
          update={update}
        />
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
        {error ? (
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
          {quantity} pcs · {pendingPrice ? "Price pending" : money(totals.net)}
        </strong>
        <Button
          variant="primary"
          disabled={
            busy ||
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
        <small>
          {wholesale
            ? allocation?.paid
              ? `${money(allocation.paid)} received · ${money(allocation.remaining)} outstanding`
              : `No payment received · ${money(allocation?.remaining || 0)} due`
            : visit.payments.length
              ? visit.payments
                  .map((p) => `${p.mode} · ${money(p.amount)}`)
                  .join(" + ")
              : "No money received"}
          {!wholesale && allocation?.remaining
            ? ` · ${money(allocation.remaining)} outstanding`
            : !wholesale && credit > 0
              ? " · balance settled with credit"
              : wholesale
                ? ""
                : " · full receipt"}
        </small>
      </footer>
      {wholesale && split ? (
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
          update={update}
          close={() => setEditor(null)}
        />
      ) : null}
      {review ? (
        <div className="sales-v2-review">
          <Sheet
            title={`Review ${wholesale ? "sales" : "retail"} invoice`}
            paused={busy}
            onClose={() => setReview(false)}
          >
            <InvoiceReview
              compact
              visit={visit}
              location={location}
              credit={credit}
              busy={busy}
              needsTaxReview={needsTaxReview}
              back={() => setReview(false)}
              confirm={onConfirm}
            />
          </Sheet>
        </div>
      ) : null}
    </section>,
    host,
  );
}
