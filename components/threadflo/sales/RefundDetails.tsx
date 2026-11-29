"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useAuth } from "@/lib/auth";
import {
  refundMethods,
  refundToday,
  type RefundIntent,
  type RefundPayable,
  type RefundState,
} from "@/lib/threadflo/sales-refunds";
import { ProductionFlow } from "../production/ProductionFlow";
import { FullScreenTask } from "../FullScreenTask";
import { salesAccountReturn } from "@/lib/threadflo/sales-account-navigation";
import {
  validSalesReturnDocument,
  type SalesReturnDocument,
} from "@/lib/threadflo/sales-return-documents";
import { Button, EditableField, RecordIdentity, Sheet, money } from "../ui";
import { CustomerIdentity } from "../CustomerEditor";
import "./refunds.css";

export function RefundDetails() {
  const auth = useAuth(),
    params = useSearchParams(),
    visit = params.get("visit") || "";
  const requestedBack = params.get("return") || "";
  const back = /^\/more\/customers\/[0-9a-f-]+\/account(?:\?[^#]*)?$/.test(
    requestedBack,
  )
    ? requestedBack
    : `/sales/sales-returns?visit=${encodeURIComponent(visit)}`;
  return (
    <ScopedRefundDetails
      key={`${auth.user?.id}:${auth.user?.businessId}:${visit}`}
      visit={visit}
      back={back}
      selected={params.get("payable") || ""}
      fromRecord={params.get("record") === "1"}
    />
  );
}
function ScopedRefundDetails({
  visit,
  back,
  selected,
  fromRecord,
}: {
  fromRecord: boolean;
  visit: string;
  back: string;
  selected: string;
}) {
  const router = useRouter();
  const auth = useAuth(),
    [state, setState] = useState<RefundState | null>(null),
    [context, setContext] = useState({
      reference: "",
      customer: "",
      returnRef: "",
      stockNote: "",
      accountReturn: "",
    }),
    [offset, setOffset] = useState(0),
    [attempt, setAttempt] = useState(0),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(true),
    [editing, setEditing] = useState<RefundPayable | null>(null);
  useEffect(() => {
    if (!auth.user || !visit) return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    void Promise.all([
      fetch(
        `/api/sales/refunds?${new URLSearchParams({ visit, offset: String(offset) })}`,
        { cache: "no-store", signal: controller.signal },
      ).then(async (r) => {
        const b = await r.json();
        if (!r.ok) throw Error(b.error || "Refund details unavailable.");
        return b as RefundState;
      }),
      fetch(`/api/sales/visits?id=${encodeURIComponent(visit)}`, {
        cache: "no-store",
        signal: controller.signal,
      }).then(async (r) => {
        const b = await r.json();
        if (!r.ok) throw Error(b.error || "Original invoice unavailable.");
        return b;
      }),
    ])
      .then(([body, source]) => {
        if (controller.signal.aborted) return;
        setState((old) =>
          offset && old
            ? {
                ...body,
                payables: [
                  ...old.payables,
                  ...body.payables.filter(
                    (p) => !old.payables.some((o) => o.id === p.id),
                  ),
                ],
                payments: [
                  ...old.payments,
                  ...body.payments.filter(
                    (p) => !old.payments.some((o) => o.id === p.id),
                  ),
                ],
              }
            : body,
        );
        const document =
          Array.isArray(source.returnDocuments) &&
          source.returnDocuments.find(
            (d: { event_id: string }) =>
              d.event_id === selected && validSalesReturnDocument(d, visit),
          );
        setContext({
          returnRef: document?.reference || "",
          stockNote:
            document &&
            document.snapshot.lines.every(
              (l: SalesReturnDocument["snapshot"]["lines"][number]) =>
                l.disposition === "Back to sale",
            )
              ? "The original return already restocked " +
                (document.snapshot.lines.length === 1 &&
                document.snapshot.lines[0].quantity === 1
                  ? "the piece."
                  : "the pieces.")
              : "The original return retains its recorded stock disposition.",
          accountReturn:
            salesAccountReturn(
              back,
              String(source.customer_id || ""),
              String(source.document.document.h.company_entity_id),
              visit,
            ) || "",
          reference:
            source.invoice_number ||
            source.document.document.h.issued_invoice_number ||
            "Original sales invoice",
          customer:
            source.document.document.h.customer_name || "Walk-in customer",
        });
      })
      .catch((reason) => {
        if (!controller.signal.aborted) setError(reason.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [auth.user, visit, offset, attempt, selected, back]);
  const canPay = ["owner", "admin", "manager"].includes(auth.user?.role || ""),
    currentPayable = selected
      ? state?.payables.find((p) => p.id === selected && p.remaining > 0)
      : state?.payables.find((p) => p.remaining > 0);
  if (
    fromRecord &&
    context.accountReturn &&
    context.returnRef &&
    !error &&
    canPay &&
    currentPayable
  ) {
    return (
      <RecordRefund
        key={currentPayable.id + ":" + attempt}
        payable={currentPayable}
        customer={context.customer}
        reference={context.reference}
        returnReference={context.returnRef}
        stockNote={context.stockNote}
        onClose={() =>
          router.replace(
            "/sales?" +
              new URLSearchParams({
                visit,
                accountReturn: context.accountReturn,
              }),
          )
        }
        onSaved={(operation) => {
          if (operation)
            router.replace(
              "/sales/return-documents/" +
                visit +
                "/" +
                selected +
                "?" +
                new URLSearchParams({
                  refund: operation,
                  accountReturn: context.accountReturn,
                }),
            );
          else {
            setOffset(0);
            setAttempt((n) => n + 1);
          }
        }}
      />
    );
  }
  return (
    <section className="wf-refund-screen" data-figma-node="2188:29889">
      <header className="wf-refund-header">
        <Link href={back} aria-label="Back to return or account">
          <img src="/approved/icons/back.svg" width="21" height="21" alt="" />
        </Link>
        <h1>Refund details</h1>
      </header>
      <div className="wf-refund-body">
        {loading ? <p role="status">Loading refund ledger…</p> : null}
        {error ? (
          <div role="alert">
            <p>{error}</p>
            <p>Payment balances are not confirmed.</p>
            <Button onClick={() => setAttempt((n) => n + 1)}>
              Reload refund details
            </Button>
          </div>
        ) : null}
        {state && !error ? (
          <>
            <div className="wf-refund-context">
              <strong>
                {context.reference} · {context.customer}
              </strong>
              <small>Original invoice and return retained</small>
            </div>
            {state.payables.map((payable) => (
              <section
                key={payable.id}
                className="wf-refund-obligation"
                data-payable={payable.id}
              >
                <div className="wf-refund-datum">
                  <strong>Refund owed</strong>
                  <small>{money(payable.amount)} against this return</small>
                  <span>Not paid at issue</span>
                </div>
                {state.payments
                  .filter((payment) => payment.payable === payable.id)
                  .map((payment) => (
                    <div key={payment.id} className="wf-refund-datum">
                      <strong>{payment.method} refund recorded</strong>
                      <small>{money(payment.amount)}</small>
                      <span>
                        {payment.reference
                          ? `Reference ${payment.reference} · `
                          : ""}
                        {payment.date}
                      </span>
                    </div>
                  ))}
                {payable.remaining > 0 ? (
                  <div className="wf-refund-datum">
                    <strong>{payable.planned_method} refund pending</strong>
                    <small>{money(payable.remaining)}</small>
                    <span>
                      Still payable · planned method, not a payment confirmation
                    </span>
                  </div>
                ) : null}
                <div className="wf-refund-datum">
                  <small>Remaining refund due</small>
                  <strong>{money(payable.remaining)}</strong>
                  <span>
                    {payable.remaining
                      ? payable.paid
                        ? "Partially refunded"
                        : "Refund not yet paid"
                      : "Refund settled"}
                  </span>
                </div>
                {canPay ? (
                  <RefundPaymentAction
                    payable={payable}
                    selected={payable.id === selected}
                    multiple={state.payables.length > 1}
                    onClick={() => setEditing(payable)}
                  />
                ) : null}
              </section>
            ))}
            {!state.payables.length && !loading ? (
              <p>
                No deferred refund payable is recorded for this invoice.
                Historical refund receipts keep their original payment status.
              </p>
            ) : null}
            <div className="wf-refund-notice">
              <strong>Refund payments do not restock</strong>
              <p>
                One physical return event receives stock only once, regardless
                of how many refund entries follow. Held goods remain unavailable
                until authorised.
              </p>
            </div>
            {!canPay ? (
              <p>
                A manager must record payment. Viewing this ledger does not send
                money.
              </p>
            ) : null}
            {state.next !== null ? (
              <Button disabled={loading} onClick={() => setOffset(state.next!)}>
                Load earlier refund entries
              </Button>
            ) : null}
          </>
        ) : null}
      </div>
      <footer className="wf-refund-footer">
        {currentPayable && canPay && !error ? (
          <Button
            variant="primary"
            disabled={loading}
            onClick={() => setEditing(currentPayable)}
          >
            Record remaining {money(currentPayable.remaining)}
          </Button>
        ) : null}
        <Link
          className={`tf-button ${currentPayable && canPay && !error ? "" : "tf-primary"}`}
          href={`/sales/record-sale?visit=${visit}`}
        >
          View original invoice
        </Link>
        {!currentPayable || !canPay || error ? (
          <Link className="tf-button" href={back}>
            Back to {back.startsWith("/more/") ? "account" : "return"}
          </Link>
        ) : null}
      </footer>
      {editing ? (
        <RecordRefund
          key={editing.id}
          payable={editing}
          customer={context.customer}
          reference={context.reference}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            setOffset(0);
            setAttempt((n) => n + 1);
          }}
        />
      ) : null}
    </section>
  );
}
function RefundPaymentAction({
  payable,
  selected,
  multiple,
  onClick,
}: {
  payable: RefundPayable;
  selected: boolean;
  multiple: boolean;
  onClick: () => void;
}) {
  const auth = useAuth(),
    [pending, setPending] = useState(false);
  useEffect(() => {
    try {
      setPending(
        Boolean(
          localStorage.getItem(
            `threadflo:refund-payment:v1:${auth.user?.businessId}:${auth.user?.id}:${payable.visit_id}:${payable.id}`,
          ),
        ),
      );
    } catch {
      setPending(true);
    }
  }, [auth.user, payable]);
  return (payable.remaining > 0 && multiple) || pending ? (
    <Button className="wf-refund-secondary" onClick={onClick}>
      {pending ? "Check retained payment request" : "Record payment when sent"}
      {selected ? " · selected return" : ""}
    </Button>
  ) : null;
}
function RecordRefund({
  payable,
  customer,
  reference,
  returnReference,
  stockNote,
  onClose,
  onSaved,
}: {
  payable: RefundPayable;
  customer: string;
  reference: string;
  onClose: () => void;
  returnReference?: string;
  stockNote?: string;
  onSaved: (operation?: string) => void;
}) {
  const auth = useAuth(),
    key = `threadflo:refund-payment:v1:${auth.user?.businessId}:${auth.user?.id}:${payable.visit_id}:${payable.id}`;
  const [rows, setRows] = useState([
      {
        method: payable.planned_method,
        amount: String(payable.remaining),
        reference: "",
      },
    ]),
    [date, setDate] = useState(refundToday()),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [retained, setRetained] = useState(false),
    [rejected, setRejected] = useState(false),
    [restored, setRestored] = useState(false),
    [expanded, setExpanded] = useState(false);
  const [review, setReview] = useState(false),
    [advanced, setAdvanced] = useState(false),
    [editingAmount, setEditingAmount] = useState(false),
    [methodOpen, setMethodOpen] = useState(false);
  const intent = useRef<RefundIntent | null>(null),
    sending = useRef(false);
  useEffect(() => {
    try {
      const saved = JSON.parse(
        localStorage.getItem(key) || "null",
      ) as RefundIntent | null;
      if (saved) {
        if (
          saved.version !== 1 ||
          saved.visit !== payable.visit_id ||
          saved.payable !== payable.id ||
          !Array.isArray(saved.payments)
        )
          throw Error("Invalid retained refund request.");
        intent.current = saved;
        setRows(
          saved.payments.map((p) => ({ ...p, amount: String(p.amount) })),
        );
        setDate(saved.date);
        setRetained(true);
      }
    } catch {
      setError(
        "The retained refund request could not be restored. Check the original payment record before continuing.",
      );
      setRetained(true);
    } finally {
      setRestored(true);
    }
  }, [key, payable.id, payable.visit_id]);
  const total =
    Math.round(
      rows.reduce((sum, row) => sum + Number(row.amount || 0), 0) * 100,
    ) / 100;
  const invalid =
    !rows.length ||
    rows.some(
      (row) => !/^\d+(\.\d{1,2})?$/.test(row.amount) || Number(row.amount) <= 0,
    ) ||
    !Number.isFinite(total) ||
    total > payable.remaining;
  async function save() {
    if (!restored || sending.current || (retained && !intent.current)) return;
    const hadIntent = Boolean(intent.current);
    sending.current = true;
    setBusy(true);
    setError("");
    try {
      if (!intent.current) {
        if (invalid)
          throw Error("Enter payment amounts within the remaining refund due.");
        intent.current = {
          version: 1,
          visit: payable.visit_id,
          payable: payable.id,
          operation: crypto.randomUUID(),
          revision: payable.revision,
          payments: rows.map((p) => ({ ...p, amount: Number(p.amount) })),
          date,
        };
      }
      // Persist before sending. An uncertain request is immutable across refresh,
      // permission errors and retries, including after the payable has changed.
      try {
        localStorage.setItem(key, JSON.stringify(intent.current));
      } catch {
        if (!hadIntent) intent.current = null;
        throw Error(
          "Could not retain the payment request on this device. No new request was sent.",
        );
      }
      setRetained(true);
      const response = await fetch("/api/sales/refunds", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(intent.current),
        }),
        body = await response.json();
      if (!response.ok) {
        setRejected(body.rejectedUncommitted === true);
        throw Error(body.error || "Refund payment could not be confirmed.");
      }
      if (
        body.payable?.id !== payable.id ||
        !Array.isArray(body.receiptIds) ||
        body.receiptIds.length !== intent.current.payments.length
      )
        throw Error("Refund acknowledgement could not be verified.");
      const operation = intent.current.operation;
      localStorage.removeItem(key);
      intent.current = null;
      onSaved(operation);
    } catch (reason) {
      setError(
        (reason instanceof Error
          ? reason.message
          : "Could not record refund.") +
          (intent.current
            ? " The original request is retained. Retry uses the same payment identity."
            : ""),
      );
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }
  if (
    returnReference &&
    !advanced &&
    !error &&
    (!retained || busy) &&
    rows.length === 1
  ) {
    const row = rows[0];
    const valueRow = (label: string, value: string) => (
      <div className="tf-review-value">
        <span>{label}</span>
        <span>{value}</span>
      </div>
    );
    const back = () => (review ? setReview(false) : onClose());
    return (
      <FullScreenTask
        title={review ? "Review refund" : "Record refund"}
        context={returnReference + " · " + customer}
        className="checkout-native-task more-account-task"
        node={review ? "2967:39557" : "2967:39517"}
        onBack={back}
        locked={busy}
        footer={
          <>
            <Button
              variant="primary"
              disabled={!restored || busy || invalid}
              onClick={() => (review ? void save() : setReview(true))}
            >
              {review ? "Confirm refund" : "Review refund"}
            </Button>
            <Button onClick={back} disabled={busy}>
              {review ? "Back" : "Cancel"}
            </Button>
          </>
        }
      >
        {review ? (
          <>
            {valueRow("Refund paid", money(total))}
            {valueRow("Method", row.method)}
            {valueRow(
              "Refund due after",
              money(Math.round((payable.remaining - total) * 100) / 100),
            )}
            <p className="checkout-note">
              No further stock movement is recorded.
            </p>
          </>
        ) : (
          <>
            {valueRow("Refund due", money(payable.remaining))}
            <EditableField label="Amount paid">
              <input
                inputMode="decimal"
                value={
                  editingAmount || !/^\d+(\.\d{1,2})?$/.test(row.amount)
                    ? row.amount
                    : money(Number(row.amount))
                }
                onFocus={() => setEditingAmount(true)}
                onBlur={() => setEditingAmount(false)}
                onChange={(e) => setRows([{ ...row, amount: e.target.value }])}
              />
            </EditableField>
            <button
              className="tf-directory-row"
              type="button"
              onClick={() => setMethodOpen(true)}
            >
              <RecordIdentity name="Method" detail={row.method} />
              <span aria-hidden="true">›</span>
            </button>
            {methodOpen && (
              <Sheet title="Refund method" onClose={() => setMethodOpen(false)}>
                {refundMethods.map((method) => (
                  <Button
                    key={method}
                    onClick={() => {
                      setRows([{ ...row, method }]);
                      setMethodOpen(false);
                    }}
                  >
                    {method}
                  </Button>
                ))}
              </Sheet>
            )}
            {valueRow("Recipient", customer)}
            <p className="checkout-note">
              Record only after sending payment. {stockNote}
            </p>
            <details className="sold-piece-search">
              <summary>Other payment details</summary>
              <Button onClick={() => setAdvanced(true)}>
                Split payment, reference or date
              </Button>
            </details>
          </>
        )}
      </FullScreenTask>
    );
  }
  return (
    <ProductionFlow label="Record refund" onClose={onClose} locked={busy}>
      <header className="wf-task-header">
        <button
          aria-label="Back to refund details"
          disabled={busy}
          onClick={onClose}
        >
          <img
            src="/approved/icons/people-back.svg"
            width="20"
            height="20"
            alt=""
          />
        </button>
        <h1>Record refund</h1>
      </header>
      <div
        className="wf-master-body wf-refund-form"
        data-figma-node="2188:12513"
      >
        <CustomerIdentity
          customer={{ name: customer, code: reference, type: "Retail" }}
          reference={`Return · ${reference}`}
        />
        <div className="wf-refund-metric">
          <small>Refund to record</small>
          <strong>{money(total || 0)}</strong>
          <small>{money(payable.remaining)} refund due on this return</small>
        </div>
        {error ? <p role="alert">{error}</p> : null}
        {retained ? (
          <p role="status">
            Original payment request retained. Editing is locked until its
            result is confirmed.
          </p>
        ) : null}
        {rejected ? (
          <Button
            onClick={() => {
              localStorage.removeItem(key);
              intent.current = null;
              onSaved();
            }}
          >
            Reload current payable and edit
          </Button>
        ) : null}
        {!expanded && !retained ? (
          <>
            <div className="wf-refund-method-display">
              <small>Method</small>
              <button
                aria-label="Change refund details"
                onClick={() => setExpanded(true)}
              >
                {rows[0]?.method} <span aria-hidden="true">›</span>
              </button>
            </div>
            <div className="wf-refund-method-display">
              <small>Recipient</small>
              <strong>{customer}</strong>
            </div>
          </>
        ) : null}
        {expanded || retained ? (
          <fieldset disabled={busy || retained}>
            {rows.map((row, index) => (
              <div className="wf-refund-payment-row" key={index}>
                <label>
                  Method
                  <select
                    aria-label="Method"
                    value={row.method}
                    onChange={(e) =>
                      setRows((old) =>
                        old.map((p, i) =>
                          i === index
                            ? {
                                ...p,
                                method: e.target.value as typeof p.method,
                              }
                            : p,
                        ),
                      )
                    }
                  >
                    {refundMethods.map((method) => (
                      <option key={method}>{method}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Amount
                  <input
                    aria-label={`Refund amount ${index + 1}`}
                    inputMode="decimal"
                    value={row.amount}
                    onChange={(e) =>
                      setRows((old) =>
                        old.map((p, i) =>
                          i === index ? { ...p, amount: e.target.value } : p,
                        ),
                      )
                    }
                  />
                </label>
                <label>
                  Payment reference (optional)
                  <input
                    maxLength={200}
                    value={row.reference}
                    onChange={(e) =>
                      setRows((old) =>
                        old.map((p, i) =>
                          i === index ? { ...p, reference: e.target.value } : p,
                        ),
                      )
                    }
                  />
                </label>
                {rows.length > 1 ? (
                  <Button
                    onClick={() =>
                      setRows((old) => old.filter((_, i) => i !== index))
                    }
                  >
                    Remove payment {index + 1}
                  </Button>
                ) : null}
              </div>
            ))}
            {rows.length < 4 ? (
              <Button
                onClick={() =>
                  setRows((old) => [
                    ...old,
                    { method: "Cash", amount: "", reference: "" },
                  ])
                }
              >
                Add another payment method
              </Button>
            ) : null}
            <label>
              Payment date
              <input
                type="date"
                max={refundToday()}
                min={payable.accounting_date}
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
            </label>
          </fieldset>
        ) : null}
        <div className="wf-refund-notice">
          <strong>Record after sending payment</strong>
          <p>
            This records the payment in the customer account. It does not send
            money or verify a provider refund.
          </p>
        </div>
        <div className="wf-refund-datum">
          <small>Stock</small>
          <strong>Already received by the original return</strong>
          <span>Quality holds and owner approval remain unchanged.</span>
        </div>
      </div>
      <footer className="wf-refund-form-footer">
        <Button
          variant="primary"
          disabled={
            !restored ||
            busy ||
            (!retained && invalid) ||
            (retained && !intent.current)
          }
          onClick={() => void save()}
        >
          {busy
            ? "Recording…"
            : retained
              ? "Retry original payment"
              : `Record ${money(total || 0)} refund`}
        </Button>
      </footer>
    </ProductionFlow>
  );
}
