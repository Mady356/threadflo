"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { PaymentReceipt } from "./PaymentReceipt";
import { SalesPaymentSafeguard } from "./SalesPaymentSafeguard";
import type { VisitRecord, SalePayment } from "@/lib/threadflo/sales-visit";
import { invoiceBalance } from "@/lib/threadflo/sales-finance";
import {
  invoiceDate,
  invoiceReceipts,
  invoicePaymentStatus,
} from "@/lib/threadflo/sales-invoice-display";
import {
  collectionAllocation,
  collectionToday,
} from "@/lib/threadflo/sales-collection";
import { Button, TaskHeader, Sheet, money } from "../ui";
import { PrimaryActionBar } from "../foundation";
import { ProductionFlow } from "../production/ProductionFlow";

const methods = ["Cash", "UPI", "Bank transfer", "Card"] as const;
const methodLabel = (mode: string) =>
  mode === "Bank transfer" ? "Bank" : mode;
function ReceivedAmount({
  label,
  value,
  invalid,
  onChange,
}: {
  label: string;
  value: number;
  invalid?: boolean;
  onChange: (n: number) => void;
}) {
  const [focused, setFocused] = useState(false),
    [raw, setRaw] = useState("");
  return (
    <input
      aria-label={label}
      aria-invalid={invalid || undefined}
      type="text"
      inputMode="decimal"
      value={
        focused
          ? raw
          : value
            ? value.toLocaleString("en-IN", { maximumFractionDigits: 2 })
            : ""
      }
      placeholder="0"
      onFocus={() => {
        setFocused(true);
        setRaw(
          value
            ? value.toLocaleString("en-IN", { maximumFractionDigits: 2 })
            : "",
        );
      }}
      onBlur={() => setFocused(false)}
      onChange={(event) => {
        const text = event.target.value.replaceAll(",", "");
        if (!/^\d*(\.\d{0,2})?$/.test(text)) return;
        setRaw(text);
        onChange(Number(text));
      }}
    />
  );
}

/** I07/I08/I09: draft -> explicit review -> authoritative linked receipt. */
export function RecordInvoicePayment({
  record,
  scope,
  location,
  canBackdate,
  busy,
  error,
  uncertain,
  permissionDenied = false,
  checkedAbsent = false,
  completedOperation,
  accountContext = false,
  onBack,
  onInvoice,
  onHistory,
  onConfirm,
  onReconcile,
  onRetry,
}: {
  record: VisitRecord;
  scope: string;
  location: string;
  canBackdate: boolean;
  busy: boolean;
  error: string;
  uncertain: boolean;
  permissionDenied?: boolean;
  checkedAbsent?: boolean;
  completedOperation: {
    id: string;
    action: string;
    recovered?: boolean;
  } | null;
  accountContext?: boolean;
  onBack: () => void;
  onInvoice?: () => void;
  onHistory: () => void;
  onConfirm: (payload: Record<string, unknown>) => Promise<boolean>;
  onReconcile: () => Promise<boolean>;
  onRetry: () => Promise<boolean>;
}) {
  const key = `threadflo:collection:v1:${scope}:${record.id}`;
  const [payments, setPayments] = useState<SalePayment[]>([
    { id: crypto.randomUUID(), mode: "Cash", amount: 0 },
  ]);
  const [date, setDate] = useState(collectionToday),
    [review, setReview] = useState(false),
    [ready, setReady] = useState(false),
    [submitting, setSubmitting] = useState(false);
  const [resultId, setResultId] = useState<string | null>(
      completedOperation?.recovered && completedOperation.action === "payment"
        ? completedOperation.id
        : null,
    ),
    [savedError, setSavedError] = useState("");
  const [receiptOpen, setReceiptOpen] = useState(false);
  const [dateEditing, setDateEditing] = useState(false);
  const [counterOpen, setCounterOpen] = useState(false);
  const openedOperation = useRef(completedOperation?.id);
  const amountInputs = useRef<HTMLFieldSetElement>(null);
  const sourceScroll = useRef<HTMLDivElement>(null);
  useEffect(() => {
    try {
      const raw = localStorage.getItem(key);
      if (raw) {
        const data = JSON.parse(raw);
        if (
          data.version !== 1 ||
          data.visit !== record.id ||
          !Array.isArray(data.payments) ||
          data.payments.length > 4 ||
          !/^\d{4}-\d{2}-\d{2}$/.test(data.date)
        )
          throw Error();
        // Never change another tenant/customer/invoice's draft or infer payment.
        if (data.customer !== record.customer_id) throw Error();
        if (
          data.payments.some(
            (p: SalePayment) =>
              !methods.includes(p.mode) ||
              !Number.isFinite(p.amount) ||
              p.amount < 0 ||
              typeof p.id !== "string",
          )
        )
          throw Error();
        setPayments(data.payments);
        setDate(data.date);
      }
    } catch {
      setSavedError(
        "The saved payment draft could not be read. No receipt was created. Re-enter the actual amounts.",
      );
    }
    setReady(true);
  }, [key, record.id, record.customer_id]);
  useEffect(() => {
    if (resultId) {
      try {
        localStorage.removeItem(key);
      } catch {
        /* No accounting effect. */
      }
      return;
    }
    if (!ready) return;
    try {
      localStorage.setItem(
        key,
        JSON.stringify({
          version: 1,
          visit: record.id,
          customer: record.customer_id,
          date,
          payments,
        }),
      );
    } catch {
      setSavedError(
        "Payment draft could not be saved on this device. Keep this page open until confirmed.",
      );
    }
  }, [key, ready, resultId, record.id, record.customer_id, date, payments]);
  useEffect(() => {
    if (
      completedOperation?.action === "payment" &&
      completedOperation.id !== openedOperation.current
    ) {
      const collection = record.collections?.find(
        (row) => row.event_id === completedOperation.id,
      );
      if (collection) {
        setResultId(collection.event_id);
        setReview(false);
        try {
          localStorage.removeItem(key);
        } catch {
          /* No financial effect. */
        }
      }
    }
  }, [completedOperation, record.collections, key]);
  useEffect(() => {
    if (error || uncertain) setReview(false);
  }, [error, uncertain]);
  const due = invoiceBalance(record),
    reference =
      record.invoice_number ||
      String(record.document.document.h.issued_invoice_number || "Invoice"),
    customer = String(record.document.document.h.customer_name || "Walk-in"),
    locked = busy || submitting,
    received =
      invoiceReceipts(record).received.reduce(
        (sum, p) => sum + Math.round(Number(p.amount) * 100),
        0,
      ) / 100;
  let allocation: ReturnType<typeof collectionAllocation> | undefined,
    validation = "";
  try {
    allocation = collectionAllocation(payments, due);
  } catch (e) {
    validation = (e as Error).message;
  }
  const dateValid =
    /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    date >= String(record.document.document.h.date) &&
    date <= collectionToday() &&
    (canBackdate || date === collectionToday());
  const collection = record.collections?.find(
    (row) => row.event_id === resultId,
  );
  const firstWholesaleCollection = Boolean(
    collection &&
    record.document.document.h.sale_type === "Wholesale" &&
    !record.adjusted &&
    !record.returned &&
    collection.actual_received_total === collection.amount &&
    collection.due_before === record.total,
  );
  const finalPayment = Boolean(allocation && allocation.remaining === 0);
  const entered =
      payments.reduce(
        (sum, p) =>
          sum + (Number.isFinite(p.amount) ? Math.round(p.amount * 100) : 0),
        0,
      ) / 100,
    overpayment = entered > due,
    firstCreditPayment =
      received === 0 &&
      record.paid === 0 &&
      !record.returned &&
      !record.adjusted &&
      record.document.document.h.sale_type === "Wholesale";
  if (!collection && (uncertain || permissionDenied))
    return (
      <SalesPaymentSafeguard
        permission={permissionDenied && !uncertain}
        reference={reference}
        context={`${reference} · ${customer}`}
        tender={ready && entered > 0 ? payments.filter(p => p.amount > 0).map(p => `${money(p.amount)} ${methodLabel(p.mode).toLowerCase()}`).join(" + ") : ""}
        original={ready && entered > 0 ? money(entered) + " · " + invoiceDate(date) : ""}
        checkedAbsent={checkedAbsent}
        error={error}
        onBack={onBack}
        onHistory={onHistory}
        onCheck={onReconcile}
        onRetry={onRetry}
      />
    );
  if (collection && (receiptOpen || !accountContext))
    return (
      <PaymentReceipt
        collection={collection}
        completed={!accountContext}
        onHistory={onHistory}
        onBack={accountContext ? () => setReceiptOpen(false) : onBack}
        onInvoice={onInvoice || onBack}
        visitId={record.id}
        source={record}
      />
    );
  function change(index: number, update: Partial<SalePayment>) {
    setPayments((old) =>
      old.map((p, i) => (i === index ? { ...p, ...update } : p)),
    );
  }
  async function confirm() {
    if (locked || !allocation || !dateValid) return;
    setSubmitting(true);
    try {
      await onConfirm({ payments, accountingDate: date });
    } finally {
      setSubmitting(false);
    }
  }
  const recovery =
    error || savedError ? (
      <div role="alert" className="sales-v2-collection-error">
        <p>{error || savedError}</p>
        {uncertain ? (
          <>
            <Button onClick={() => void onReconcile()}>
              Check saved result
            </Button>
            <Button onClick={() => void onRetry()}>Retry same operation</Button>
          </>
        ) : error ? (
          <Button onClick={() => window.location.reload()}>
            Reload current balance
          </Button>
        ) : null}
      </div>
    ) : null;
  if (review && allocation && !collection && !accountContext) {
    const leaveReview = () => {
      if (!locked) setReview(false);
    };
    return (
      <ProductionFlow
        label="Review payment"
        locked={locked}
        onClose={leaveReview}
        className="invoice-payment-review"
      >
        <TaskHeader
          title="Review payment"
          context={`${reference} · ${customer}`}
          backLabel="Back to payment entry"
          onBack={leaveReview}
          disabled={locked}
        />
        <div
          className="invoice-payment-review-body"
          data-figma-node={finalPayment ? "2959:31644" : "2959:31393"}
        >
          <dl>
            <div>
              <dt>Received</dt>
              <dd>{money(allocation.amount)}</dd>
            </div>
            <div>
              <dt>Method</dt>
              <dd>
                {payments
                  .map((payment) => methodLabel(payment.mode))
                  .join(" + ")}
              </dd>
            </div>
            <div>
              <dt>Date</dt>
              <dd>{invoiceDate(date)}</dd>
            </div>
            {payments.map((payment) => (
              <div key={payment.id}>
                <dt>
                  {payments.length > 1
                    ? `${methodLabel(payment.mode)} · ${money(payment.amount)}`
                    : "Reference / counter"}
                </dt>
                <dd>
                  {payment.reference ||
                    (payment.mode === "Cash" ? location : "") ||
                    "Not provided"}
                </dd>
              </div>
            ))}
          </dl>
          <h2>Balance</h2>
          <dl>
            <div>
              <dt>Before</dt>
              <dd>{money(due)}</dd>
            </div>
            <div>
              <dt>After</dt>
              <dd>{money(allocation.remaining)}</dd>
            </div>
          </dl>
          <p>
            Records actual funds received as a linked receipt. Does not reissue
            the invoice or move stock.
          </p>
          {recovery}
        </div>
        <PrimaryActionBar flow>
          <Button
            variant="primary"
            disabled={locked}
            onClick={() => void confirm()}
          >
            {locked ? "Recording…" : "Confirm payment"}
          </Button>
          <Button disabled={locked} onClick={leaveReview}>
            Back
          </Button>
        </PrimaryActionBar>
      </ProductionFlow>
    );
  }
  return (
    <section
      className={`sales-v2-collection-task${!accountContext && !collection ? " invoice-payment-entry" : ""}`}
      data-figma-node={
        collection
          ? Number(collection.due_after) === 0
            ? "2488:15826"
            : "2488:15795"
          : accountContext
            ? finalPayment
              ? "2488:15958"
              : "2488:15857"
            : overpayment
              ? "2959:31846"
              : finalPayment
                ? "2959:31586"
                : "2959:31335"
      }
    >
      <TaskHeader
        title={collection ? "Payment recorded" : "Record payment"}
        context={
          !accountContext && !collection
            ? `${reference} · ${customer}`
            : undefined
        }
        backIcon="invoice-wholesale"
        onBack={onBack}
        backLabel={
          accountContext ? "Back to customer account" : "Back to invoice"
        }
        disabled={locked}
      />
      {collection ? (
        <>
          <div className="sales-v2-collection-scroll sales-v2-collection-result">
            <div className="sales-v2-collection-success">
              <Image
                src="/approved/icons/collection-success.svg"
                width={26}
                height={26}
                unoptimized
                alt=""
              />
            </div>
            <h2>Payment recorded</h2>
            <p>A linked receipt has been created for this collection.</p>
            <section className="sales-v2-collection-receipt-summary">
              <div>
                <strong>{collection.reference}</strong>
                <strong>{money(collection.amount)}</strong>
              </div>
              <p>
                {collection.snapshot.invoice || reference} ·{" "}
                {collection.snapshot.customer || customer}
              </p>
              <p>
                {collection.snapshot.methods
                  .map((p) => methodLabel(p.mode))
                  .join(" + ")}
                {collection.snapshot.methods.some((p) => p.reference)
                  ? ` · ${collection.snapshot.methods
                      .map((p) => p.reference)
                      .filter(Boolean)
                      .join(" + ")}`
                  : collection.snapshot.location
                    ? ` · ${collection.snapshot.location}`
                    : ""}
              </p>
              <small>
                {invoiceDate(collection.accounting_date)} · staff-recorded
              </small>
            </section>
            <section className="sales-v2-collection-reconciled">
              <small>Before · {money(collection.due_before)}</small>
              <strong>Outstanding now · {money(collection.due_after)}</strong>
              <small>
                Total received to date ·{" "}
                {money(collection.actual_received_total)}
              </small>
            </section>
            <button
              type="button"
              className="sales-v2-record-option"
              onClick={() => setReceiptOpen(true)}
            >
              <span>View payment receipt · {collection.reference}</span>
              <span aria-hidden="true">›</span>
            </button>
            <button
              type="button"
              className="sales-v2-record-option"
              onClick={onHistory}
            >
              <span>View all payments on {reference}</span>
              <span aria-hidden="true">›</span>
            </button>
            <p className="sales-v2-collection-preserved">
              {firstWholesaleCollection
                ? "Original full-credit invoice remains unchanged."
                : Number(collection.due_after) === 0
                  ? `${invoicePaymentStatus(record) === "Settled" ? "Settled" : "Fully paid"}. Original ${reference} and earlier receipts retained.`
                  : "Earlier receipts remain linked. No stock or invoice edit."}
            </p>
          </div>
          <footer className="sales-v2-service-record-footer sales-v2-record-task-footer">
            <strong>
              {collection.reference} · {money(collection.amount)} received
            </strong>
            <Button variant="primary" onClick={onBack}>
              {accountContext
                ? "Return to customer account"
                : invoiceBalance(record) === 0
                  ? invoicePaymentStatus(record) === "Settled"
                    ? "View settled invoice"
                    : "View fully paid invoice"
                  : `View invoice · ${money(invoiceBalance(record))} due`}
            </Button>
            <small>
              {accountContext
                ? `${customer} · ${invoiceBalance(record) === 0 ? (invoicePaymentStatus(record) === "Settled" ? "settled" : "paid in full") : `${money(invoiceBalance(record))} outstanding after receipt`}`
                : "One receipt created · no duplicate invoice or stock event"}
            </small>
          </footer>
        </>
      ) : (
        <>
          <div
            className="sales-v2-collection-scroll"
            ref={sourceScroll}
            inert={review ? true : undefined}
          >
            {accountContext && (
              <header className="sales-v2-collection-heading">
                <h2>
                  {reference} · {customer}
                </h2>
                <p>Record funds actually received on this invoice</p>
              </header>
            )}
            {!accountContext ? (
              <dl className="invoice-payment-balances">
                <div>
                  <dt>Outstanding</dt>
                  <dd>{money(due)}</dd>
                </div>
                <div>
                  <dt>Previously received</dt>
                  <dd>{money(received)}</dd>
                </div>
              </dl>
            ) : (
              <div className="sales-v2-collection-balances">
                <div>
                  <strong>{money(due)}</strong>
                  <small>Outstanding</small>
                </div>
                <div>
                  <strong>{money(received)}</strong>
                  <small>Previously received</small>
                </div>
              </div>
            )}
            <fieldset
              ref={amountInputs}
              disabled={locked || !ready}
              className="sales-v2-collection-payments"
            >
              {payments.map((p, index) => (
                <div className="sales-v2-collection-payment" key={p.id}>
                  <label
                    className={`sales-v2-collection-amount${overpayment ? " exceeds-balance" : ""}`}
                  >
                    {payments.length > 1
                      ? `${methodLabel(p.mode)} amount received`
                      : "Amount received"}
                    <span>
                      <span aria-hidden="true">₹</span>
                      <ReceivedAmount
                        invalid={overpayment}
                        label={
                          payments.length > 1
                            ? `${methodLabel(p.mode)} amount received`
                            : "Amount received"
                        }
                        value={p.amount}
                        onChange={(amount) => change(index, { amount })}
                      />
                    </span>
                  </label>
                  <fieldset className="sales-v2-collection-methods">
                    <legend>Received via</legend>
                    <div>
                      {methods.map((mode) => (
                        <Button
                          key={mode}
                          aria-pressed={p.mode === mode}
                          disabled={payments.some(
                            (other, i) => i !== index && other.mode === mode,
                          )}
                          onClick={() =>
                            change(index, {
                              mode,
                              reference: p.mode === mode ? p.reference : "",
                            })
                          }
                        >
                          {methodLabel(mode)}
                        </Button>
                      ))}
                    </div>
                  </fieldset>
                  {payments.length > 1 ? (
                    <button
                      type="button"
                      className="sv-text-link"
                      onClick={() =>
                        setPayments((old) => old.filter((_, i) => i !== index))
                      }
                    >
                      Remove {methodLabel(p.mode)} split
                    </button>
                  ) : null}
                  {p.mode !== "Cash" && payments.length > 1 ? (
                    <label className="sales-v2-collection-reference">
                      Payment reference (optional)
                      <input
                        aria-label={`${methodLabel(p.mode)} payment reference`}
                        maxLength={200}
                        value={p.reference || ""}
                        onChange={(e) =>
                          change(index, { reference: e.target.value })
                        }
                      />
                    </label>
                  ) : null}
                </div>
              ))}
            </fieldset>
            <div className="sales-v2-collection-info">
              {dateEditing ? (
                <label>
                  Received on
                  <input
                    aria-label="Customer payment date"
                    type="date"
                    min={String(record.document.document.h.date)}
                    max={collectionToday()}
                    value={date}
                    disabled={locked}
                    autoFocus
                    onChange={(e) => setDate(e.target.value)}
                    onBlur={() => setDateEditing(false)}
                  />
                </label>
              ) : canBackdate ? (
                <button
                  type="button"
                  className="sales-v2-received-date"
                  aria-label="Change received date"
                  disabled={locked}
                  onClick={() => setDateEditing(true)}
                >
                  <span>Received on</span>
                  <strong>{invoiceDate(date)}</strong>
                </button>
              ) : (
                <div className="sales-v2-received-date">
                  <span>Received on</span>
                  <strong>{invoiceDate(date)}</strong>
                </div>
              )}
              {payments.length === 1 && payments[0].mode !== "Cash" ? (
                <label className="sales-v2-collection-inline-reference">
                  <span>
                    {accountContext
                      ? payments[0].mode + " ·"
                      : "Payment reference"}
                  </span>
                  <input
                    aria-label={`${methodLabel(payments[0].mode)} payment reference`}
                    placeholder="Payment reference (optional)"
                    maxLength={200}
                    value={payments[0].reference || ""}
                    disabled={locked}
                    onChange={(e) => change(0, { reference: e.target.value })}
                  />
                </label>
              ) : !accountContext &&
                payments.length === 1 &&
                payments[0].mode === "Cash" ? (
                <button
                  type="button"
                  className="invoice-payment-counter"
                  onClick={() => setCounterOpen(true)}
                >
                  <span>
                    Cash counter
                    <small>{location || "Counter not recorded"}</small>
                  </span>
                  <span aria-hidden="true">›</span>
                </button>
              ) : (
                <p>
                  {payments[0]?.mode === "Cash"
                    ? "Cash counter"
                    : "Staff-recorded collection"}
                  {location ? ` · ${location}` : ""}
                </p>
              )}
            </div>
            {!accountContext ? (
              <>
                <dl className="invoice-payment-balances invoice-payment-projection">
                  <div>
                    <dt>Outstanding after payment</dt>
                    <dd>
                      {overpayment ? "—" : money(allocation?.remaining ?? due)}
                    </dd>
                  </div>
                </dl>
                {overpayment && (
                  <p role="alert" className="invoice-payment-warning">
                    Amount exceeds outstanding balance{" "}
                    <button
                      type="button"
                      onClick={() => {
                        const field =
                          amountInputs.current?.querySelector("input");
                        field?.focus();
                        field?.select();
                      }}
                    >
                      Edit payment amount
                    </button>
                  </p>
                )}
              </>
            ) : (
              <aside
                className={`sales-v2-collection-validation${overpayment ? " sales-v2-collection-overpayment" : ""}`}
                role={overpayment ? "alert" : undefined}
              >
                <strong>
                  {overpayment
                    ? `Payment exceeds ${money(due)} due`
                    : `Projected outstanding · ${money(allocation?.remaining ?? due)}`}
                </strong>
                <p>
                  {overpayment
                    ? "Amount is larger than outstanding balance. No new tax invoice or stock movement."
                    : firstCreditPayment
                      ? "Full-credit invoice: first payment later. No new tax invoice or stock movement."
                      : payments.every((p) => p.mode === "Cash")
                        ? "Cash counted at counter; collector confirms possession. No new tax invoice or stock movement."
                        : "Confirm funds actually received. Bank/UPI/Card is staff-recorded, not provider-verified. No stock movement."}
                </p>
              </aside>
            )}
            {payments.length < 4 ? (
              <button
                type="button"
                className="sv-text-link sales-v2-collection-split"
                disabled={locked}
                onClick={() => {
                  const mode = methods.find(
                    (m) => !payments.some((p) => p.mode === m),
                  );
                  if (mode)
                    setPayments((old) => [
                      ...old,
                      { id: crypto.randomUUID(), mode, amount: 0 },
                    ]);
                }}
              >
                Split payment
              </button>
            ) : null}
            {payments.some((p) => p.amount > 0) &&
            !allocation &&
            !overpayment ? (
              <p role="alert" className="sales-v2-caption">
                {validation}
              </p>
            ) : null}
            {!dateValid ? (
              <p role="alert" className="sales-v2-caption">
                Choose an authorised date between the invoice date and today.
              </p>
            ) : null}
            {recovery}
          </div>
          <footer
            className="sales-v2-service-record-footer sales-v2-record-task-footer"
            inert={review ? true : undefined}
          >
            <strong>
              {accountContext ? reference + " · " : ""}
              {money(overpayment ? entered : allocation?.amount || 0)}{" "}
              {overpayment && accountContext ? "exceeds due" : "received"}
            </strong>
            <Button
              variant="primary"
              disabled={
                locked ||
                (!allocation && (!accountContext || !overpayment)) ||
                !dateValid ||
                !ready ||
                record.collectionDocumentsAvailable === false
              }
              onClick={() => {
                if (overpayment) {
                  const input =
                    amountInputs.current?.querySelector<HTMLInputElement>(
                      "input",
                    );
                  input?.focus();
                  input?.select();
                } else {
                  if (accountContext && sourceScroll.current)
                    sourceScroll.current.scrollTop = 0;
                  setReview(true);
                }
              }}
            >
              {!accountContext
                ? "Review payment"
                : overpayment
                  ? "Edit payment amount"
                  : firstCreditPayment
                    ? "Review payment"
                    : finalPayment
                      ? "Review final payment"
                      : `Review ${money(allocation?.amount || 0)} payment`}
            </Button>
            {(accountContext ||
              record.collectionDocumentsAvailable === false) && (
              <small>
                {record.collectionDocumentsAvailable === false
                  ? "Linked receipt migration required. No payment recorded."
                  : overpayment
                    ? "Cannot collect more than the amount due."
                    : firstCreditPayment
                      ? "Full-credit invoice remains unchanged."
                      : finalPayment
                        ? "Final balance will be ₹0 when received."
                        : "No receipt until payment is confirmed."}
              </small>
            )}
          </footer>
          {counterOpen && (
            <Sheet title="Cash counter" onClose={() => setCounterOpen(false)}>
              <p>{location || "Counter not recorded"}</p>
              <Button variant="primary" onClick={() => setCounterOpen(false)}>
                Done
              </Button>
            </Sheet>
          )}
          {review && allocation ? (
            <div
              className="sales-v2-collection-review"
              data-figma-node={
                accountContext
                  ? finalPayment
                    ? "2488:15999"
                    : "2488:15898"
                  : finalPayment
                    ? "2475:9514"
                    : "2475:9362"
              }
            >
              <Sheet
                title="Review payment"
                closeIconSrc="/approved/icons/collection-close.svg"
                onClose={() => setReview(false)}
                paused={locked}
              >
                <p className="sales-v2-collection-review-reference">
                  {reference} · {customer}
                </p>
                <section className="sales-v2-collection-review-card">
                  <small>Amount received</small>
                  <strong>{money(allocation.amount)}</strong>
                  <p>
                    {payments.map((p) => methodLabel(p.mode)).join(" + ")}
                    {payments.some((p) => p.reference)
                      ? ` · ${payments
                          .map((p) => p.reference)
                          .filter(Boolean)
                          .join(" + ")}`
                      : location
                        ? ` · ${location}`
                        : ""}
                  </p>
                  <small>{invoiceDate(date)}</small>
                  <b>
                    {money(due)} due → {money(allocation.remaining)} after
                    receipt
                  </b>
                </section>
                <aside className="sales-v2-collection-review-note">
                  <p>
                    This records actual funds received and creates one linked
                    receipt.
                  </p>
                  <small>
                    Does not change issued invoice items, tax or stock.
                  </small>
                </aside>
                <Button
                  variant="primary"
                  disabled={locked}
                  onClick={() => void confirm()}
                >
                  {locked
                    ? "Recording…"
                    : finalPayment
                      ? "Confirm final payment"
                      : `Confirm ${money(allocation.amount)} received`}
                </Button>
              </Sheet>
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}
