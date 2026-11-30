"use client";
import { useEffect, useState } from "react";
import {
  amount,
  approvedCharges,
  charges,
  payable,
  type Job,
} from "@/lib/production/workspace";
import { accountingToday } from "@/lib/threadflo/accounting-date";
import { FullScreenTask } from "../FullScreenTask";
import { Button, DirectoryRecord, money } from "../ui";
import { useProduction } from "./useProduction";

export type PostedPayment = {
  action: string;
  entity: string;
  operationId: string;
  job: Job;
  event: {
    id: string;
    payload: {
      amount: string | number;
      date: string;
      method: string;
      reference?: string;
      pendingApproval?: number;
    };
  };
};
export function validReceipt(
  row: PostedPayment | null,
  job: Pick<Job, "entity" | "worker" | "id">,
  operation: string,
): row is PostedPayment {
  return Boolean(
    row &&
    row.action === "payment" &&
    row.operationId === operation &&
    row.event?.id === operation &&
    row.entity === job.entity &&
    row.job?.id === job.id &&
    row.job.worker === job.worker &&
    Number(row.event.payload.amount) > 0 &&
    row.event.payload.method,
  );
}
function valueRow(label: string, value: string) {
  return (
    <div className="tf-review-value">
      <span>{label}</span>
      <span>{value}</span>
    </div>
  );
}

export function WorkerPayment({
  job,
  user,
  name,
  code,
  business,
  pendingApproval,
  close,
  rememberOperation,
  recorded,
}: {
  job: Job;
  user: string;
  name: string;
  code: string;
  business: string;
  pendingApproval: number | null;
  close: () => void;
  rememberOperation: (id: string) => void;
  recorded: (payment: PostedPayment) => void;
}) {
  const api = useProduction(job.entity, user, {
    query: "",
    filter: "All",
    page: 1,
    worker: job.worker,
  });
  const due = payable(job) ?? 0;
  const [paid, setPaid] = useState(String(due)),
    [method, setMethod] = useState("Cash");
  const [date, setDate] = useState(accountingToday),
    [reference, setReference] = useState("");
  const [review, setReview] = useState(false),
    [receipt, setReceipt] = useState<PostedPayment | null>(null);
  const pending = api.pendingCommand;
  const ownPending = pending?.action === "payment" && pending.id === job.id;
  const [editingMethod, setEditingMethod] = useState(false);
  const [operation, setOperation] = useState("");
  const locked = api.busy || api.uncertain;
  const valid =
    /^\d+(?:\.\d{1,2})?$/.test(paid) &&
    Number(paid) > 0 &&
    Number(paid) <= due &&
    /^\d{4}-\d{2}-\d{2}$/.test(date);
  const context = [name, code].filter(Boolean).join(" · ");
  useEffect(() => {
    if (validReceipt(api.recovered, job, operation)) setReceipt(api.recovered);
  }, [api.recovered, job, operation]);
  async function confirm() {
    if (!valid || !review || locked) return;
    const id = crypto.randomUUID();
    setOperation(id);
    rememberOperation(id);
    const result = await api.command({
      action: "payment",
      id: job.id,
      revision: job.revision,
      operationId: id,
      payload: { amount: paid, method, date, reference },
    });
    if (validReceipt(result, job, id)) setReceipt(result);
  }
  if (receipt)
    return (
      <WorkerPaymentReceipt
        receipt={receipt}
        name={name}
        code={code}
        business={business}
        done={() => recorded(receipt)}
      />
    );
  const approvalPending =
    pendingApproval ??
    (job.rate.due === "approval"
      ? amount(Math.max(0, (charges(job) ?? 0) - job.rate.approved))
      : 0);
  const back = () => {
    if (!locked) {
      if (editingMethod) setEditingMethod(false);
      else if (review) setReview(false);
      else close();
    }
  };
  return (
    <FullScreenTask
      title={
        editingMethod
          ? "Payment details"
          : review
            ? "Review payment"
            : "Record payment"
      }
      context={context}
      node={review ? "2967:38697" : "2967:38652"}
      className="checkout-native-task worker-payment"
      onBack={back}
      locked={locked}
      footer={
        <>
          <Button
            variant="primary"
            disabled={locked || (editingMethod ? !date : !valid || !api.data)}
            onClick={
              editingMethod
                ? () => setEditingMethod(false)
                : review
                  ? () => void confirm()
                  : () => setReview(true)
            }
          >
            {editingMethod
              ? "Done"
              : review
                ? "Confirm payment"
                : "Review payment"}
          </Button>
          {!editingMethod && (
            <Button disabled={locked} onClick={back}>
              {review ? "Back" : "Cancel"}
            </Button>
          )}
        </>
      }
    >
      {editingMethod ? (
        <>
          {valueRow("Job", job.reference)}
          <label className="tf-editable-field">
            <span>Payment method</span>
            <select
              aria-label="Payment method"
              value={method}
              onChange={(e) => setMethod(e.target.value)}
              disabled={locked}
            >
              {["Cash", "UPI", "Bank transfer", "Cheque"].map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
          </label>
          <label className="tf-editable-field">
            Payment date
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              disabled={locked}
            />
          </label>
          <label className="tf-editable-field">
            Reference
            <input
              value={reference}
              onChange={(e) => setReference(e.target.value)}
              disabled={locked}
            />
          </label>
        </>
      ) : review ? (
        <>
          {valueRow("Paid to " + name, money(Number(paid)))}
          {valueRow("Method", method)}
          {date !== accountingToday() && valueRow("Payment date", date)}
          {reference && valueRow("Reference", reference)}
          {valueRow("Approved charges", money(approvedCharges(job)!))}
          {Boolean(job.advanceApplied) &&
            valueRow("Advance applied", money(job.advanceApplied!))}
          {job.paid > 0 &&
            valueRow("Payments already recorded", money(job.paid))}
        </>
      ) : (
        <>
          {valueRow("Approved amount due", money(due))}
          <label className="tf-editable-field worker-amount-paid">
            <span>Amount paid</span>
            <span className="worker-paid-prefix" aria-hidden="true">₹</span>
            <input
              type="text"
              inputMode="decimal"
              value={paid}
              onChange={(e) => setPaid(e.target.value)}
              disabled={locked}
            />
          </label>
          <DirectoryRecord
            name="Payment method"
            detail={method}
            onClick={() => setEditingMethod(true)}
            disabled={locked}
          />
        </>
      )}
      {!editingMethod &&
        !review &&
        Boolean(job.advanceApplied) &&
        valueRow("Advance already applied", money(job.advanceApplied!))}
      {!editingMethod &&
        !review &&
        job.paid > 0 &&
        valueRow("Payments already recorded", money(job.paid))}
      {!editingMethod &&
        valid &&
        valueRow(
          review ? "Amount due after" : "Balance after payment",
          money(amount(due - Number(paid))),
        )}
      {!editingMethod && (
        <p className="checkout-note">
          {review
            ? approvalPending > 0
              ? "Pending approval remains " +
                money(approvalPending) +
                ". Payment does not approve that charge."
              : "Confirm only after sending payment."
            : "Record only after sending payment." +
              (approvalPending > 0
                ? " The " +
                  money(approvalPending) +
                  " pending approval is excluded."
                : "")}
        </p>
      )}
      {!editingMethod && !valid && (
        <p role="alert">
          Enter a positive amount within the approved amount due and a valid
          payment date.
        </p>
      )}
      {api.error && <p role="alert">{api.error}</p>}
      {api.uncertain &&
        (ownPending ? (
          <div>
            <p role="status">
              Check the original payment before recording another.
            </p>
            <Button
              disabled={api.busy}
              onClick={() => {
                setOperation(pending.operationId);
                void api.check();
              }}
            >
              Check original payment
            </Button>
            <Button
              disabled={api.busy}
              onClick={() => {
                setOperation(pending.operationId);
                void api.retry();
              }}
            >
              Retry original payment
            </Button>
          </div>
        ) : (
          <a href={`/production?entity=${encodeURIComponent(job.entity)}`}>
            Check the pending Production operation
          </a>
        ))}
    </FullScreenTask>
  );
}
export function WorkerPaymentReceipt({
  receipt,
  name,
  code,
  business,
  done,
}: {
  receipt: PostedPayment;
  name: string;
  code: string;
  business: string;
  done: () => void;
}) {
  const [shareMessage, setShareMessage] = useState("");
  const context = [name, code].filter(Boolean).join(" · ");
  const payment = receipt.event.payload,
    balance = payable(receipt.job);
  const approved = approvedCharges(receipt.job);
  const previous = amount(receipt.job.paid - Number(payment.amount));
  const rows = [
    ["Paid to", name],
    ...(code ? [["Worker", code]] : []),
    ...(approved === null ? [] : [["Approved charges", money(approved)]]),
    ...(receipt.job.advanceApplied
      ? [["Advance applied", money(receipt.job.advanceApplied)]]
      : []),
    ...(previous > 0 ? [["Payments already recorded", money(previous)]] : []),
    ["Payment · " + payment.method, money(Number(payment.amount))],

    ...(balance === null ? [] : [["Approved balance due", money(balance)]]),
  ];
  const details = [
    ["Job", receipt.job.reference],
    ["Date", payment.date],
    ...(payment.reference ? [["Reference", payment.reference]] : []),
  ];
  const pendingNote = payment.pendingApproval
    ? "Pending approval · " +
      money(payment.pendingApproval) +
      " · not included in this payment."
    : "";
  async function share() {
    const text = [
      business,
      "Job worker payment",
      ...[...rows, ...details].map(([label, value]) => label + " · " + value),
      pendingNote,
    ]
      .filter(Boolean)
      .join("\n");
    try {
      if (navigator.share)
        await navigator.share({ title: "Job worker payment", text });
      else {
        await navigator.clipboard.writeText(text);
        setShareMessage("Receipt copied.");
      }
    } catch (e) {
      if ((e as Error).name !== "AbortError")
        setShareMessage("Could not share the receipt. Try again.");
    }
  }
  return (
    <FullScreenTask
      title="Payment receipt"
      context={context}
      node="2967:38740"
      onBack={done}
      className="checkout-native-task worker-payment-receipt"
      footer={
        <>
          <Button variant="primary" onClick={() => void share()}>
            Share receipt
          </Button>
          <Button onClick={done}>Done</Button>
        </>
      }
    >
      <article className="worker-payment-paper">
        <small>{business}</small>
        <details className="worker-receipt-details">
          <summary aria-label="Job worker payment, show date and original job">
            <h2>Job worker payment</h2>
          </summary>
          {details.map(([label, value]) => (
            <div key={label}>{valueRow(label, value)}</div>
          ))}
        </details>
        {rows.map(([label, value]) => (
          <div key={label}>{valueRow(label, value)}</div>
        ))}
        {pendingNote && <p className="checkout-note">{pendingNote}</p>}
      </article>
      {shareMessage && <p role="status">{shareMessage}</p>}
    </FullScreenTask>
  );
}
