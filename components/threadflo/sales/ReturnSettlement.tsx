"use client";
import { useEffect, useRef } from "react";
import { ProductionFlow } from "../production/ProductionFlow";
import { Button, money } from "../ui";
import { refundMethods } from "@/lib/threadflo/sales-refunds";
import "./refunds.css";
export function ReturnSettlement({
  amount,
  reference,
  customer,
  items,
  outcome,
  setOutcome,
  method,
  setMethod,
  busy,
  identified,
  error,
  onClose,
  onConfirm,
}: {
  amount: number;
  reference: string;
  customer: string;
  items: string;
  outcome: string;
  setOutcome: (value: string) => void;
  method: string;
  setMethod: (value: string) => void;
  busy: boolean;
  identified: boolean;
  error: string;
  onClose: () => void;
  onConfirm: () => void;
}) {
  if (outcome === "Store credit")
    return (
      <ProductionFlow label="Return settlement" onClose={onClose} locked={busy}>
        <header className="wf-refund-header">
          <button
            disabled={busy}
            aria-label="Change settlement"
            onClick={() => setOutcome("Refund")}
          >
            <img src="/approved/icons/back.svg" width="21" height="21" alt="" />
          </button>
          <h1>Return settlement</h1>
        </header>
        <div className="wf-refund-body" data-figma-node="2197:13256">
          <div className="wf-refund-context">
            <strong>
              {reference} · {customer}
            </strong>
            <small>Store credit selected</small>
          </div>
          <div className="wf-refund-datum">
            <strong>Returned item</strong>
            <small>{items}</small>
            <span>{money(amount)}</span>
          </div>
          <div className="wf-refund-datum wf-refund-method">
            <small>Settlement method</small>
            <strong>Customer store credit</strong>
          </div>
          <div className="wf-refund-datum">
            <strong>Credit to issue</strong>
            <small>{money(amount)} customer-linked</small>
            <span>Available after recording</span>
          </div>
          <div className="wf-refund-notice">
            <strong>Not a cash refund</strong>
            <p>
              The original invoice and physical return remain traceable; credit
              lives in the customer account.
            </p>
          </div>
          {error ? <p role="alert">{error}</p> : null}
          {!identified ? (
            <p role="alert">
              An identified customer is required for spendable credit.
            </p>
          ) : null}
        </div>
        <footer className="wf-refund-footer">
          <Button
            variant="primary"
            disabled={busy || !identified}
            onClick={onConfirm}
          >
            {busy ? "Recording…" : "Record return & credit"}
          </Button>
          <Button disabled={busy} onClick={() => setOutcome("Refund")}>
            Change settlement
          </Button>
        </footer>
      </ProductionFlow>
    );
  return (
    <SettlementSheet
      amount={amount}
      items={items}
      outcome={outcome}
      setOutcome={setOutcome}
      method={method}
      setMethod={setMethod}
      busy={busy}
      identified={identified}
      error={error}
      onClose={onClose}
      onConfirm={onConfirm}
    />
  );
}
function SettlementSheet(
  props: Omit<Parameters<typeof ReturnSettlement>[0], "reference" | "customer">,
) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="wf-return-settlement"
      aria-labelledby="return-settlement-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!props.busy) props.onClose();
      }}
    >
      <span className="wf-return-handle" aria-hidden="true" />
      <header>
        <h2 id="return-settlement-title">Return settlement</h2>
        <button
          disabled={props.busy}
          aria-label="Close settlement"
          onClick={props.onClose}
        >
          <img
            src="/approved/icons/return-close.svg"
            width="20"
            height="20"
            alt=""
          />
        </button>
      </header>
      <div className="wf-return-settlement-body" data-figma-node="2188:25207">
        <p className="wf-return-summary">
          {props.items} · value {money(props.amount)}
        </p>
        <h3>How should this be settled?</h3>
        <div className="wf-return-choices">
          {["Refund", "Store credit", "Exchange"].map((option) => (
            <button
              disabled={
                props.busy || (option !== "Refund" && !props.identified)
              }
              key={option}
              aria-pressed={props.outcome === option}
              onClick={() => props.setOutcome(option)}
            >
              {option === "Store credit" ? "Credit" : option}
            </button>
          ))}
        </div>
        <div className="wf-return-settlement-details">
          <div>
            <small>
              {props.outcome === "Exchange"
                ? "Return value"
                : props.outcome === "Balance adjustment"
                  ? "Balance reduction"
                  : "Refund amount"}
            </small>
            <strong>{money(props.amount)}</strong>
          </div>
          {props.outcome === "Refund" ? (
            <>
              <label>
                Method
                <select
                  disabled={props.busy}
                  value={props.method}
                  onChange={(e) => props.setMethod(e.target.value)}
                >
                  {refundMethods.map((method) => (
                    <option key={method}>{method}</option>
                  ))}
                </select>
              </label>
              <small>Actual refund reference can be recorded later</small>
            </>
          ) : (
            <p>
              {props.outcome === "Exchange"
                ? "Choose replacement items next. The return is not committed until the replacement is explicitly confirmed."
                : "Reduce the unpaid invoice balance. No refund payment is recorded."}
            </p>
          )}
        </div>
        <div className="wf-refund-notice">
          <strong>
            {props.outcome === "Refund"
              ? "Return can be recorded before payment is sent."
              : "Original invoice preserved"}
          </strong>
          <p>
            {props.outcome === "Refund"
              ? "This creates a payable, not a paid refund."
              : "Stock and customer balance update once when confirmed."}
          </p>
        </div>
        {props.error ? <p role="alert">{props.error}</p> : null}
        <Button
          variant="primary"
          disabled={props.busy}
          onClick={props.onConfirm}
        >
          {props.busy
            ? "Recording…"
            : props.outcome === "Exchange"
              ? "Choose replacement items"
              : "Confirm return"}
        </Button>
        <small>Stock and customer balance update once.</small>
      </div>
    </dialog>
  );
}
