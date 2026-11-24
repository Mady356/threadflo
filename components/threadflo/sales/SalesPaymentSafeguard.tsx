"use client";
import { useState } from "react";
import { Button, TaskHeader } from "../ui";
import "./payment-safeguard.css";

export function SalesPaymentSafeguard({
  permission,
  reference,
  context,
  checkedAbsent,
  error,
  onBack,
  onHistory,
  onCheck,
  onRetry,
}: {
  permission: boolean;
  reference: string;
  context: string;
  checkedAbsent: boolean;
  error: string;
  onBack: () => void;
  onHistory: () => void;
  onCheck: () => Promise<boolean>;
  onRetry: () => Promise<boolean>;
}) {
  const [checking, setChecking] = useState(false);
  async function check() {
    if (checking) return;
    setChecking(true);
    try {
      await (checkedAbsent ? onRetry() : onCheck());
    } finally {
      setChecking(false);
    }
  }
  return (
    <section
      className="sales-v2-collection-task tf-payment-safeguard"
      data-figma-node={permission ? "2475:10046" : "2475:10008"}
    >
      <TaskHeader
        title={
          permission ? "Payment access required" : "Payment status uncertain"
        }
        onBack={onBack}
        backLabel="Back to invoice"
        backIcon="invoice-wholesale"
      />
      <div className="sales-v2-collection-scroll tf-payment-safeguard-scroll">
        <span className="tf-payment-safety-icon" aria-hidden="true">
          <span>!</span>
        </span>
        <h2>
          {permission
            ? "You cannot record this payment"
            : "Could not confirm receipt"}
        </h2>
        <p className="tf-payment-safeguard-context">{context}</p>
        <section className="tf-payment-safeguard-reason">
          <h3>What happened</h3>
          <p>
            {permission
              ? "Your current access does not allow this receipt to be created."
              : "A network error prevented confirmation of whether the payment was saved."}
          </p>
        </section>
        <aside>
          <h3>Before proceeding</h3>
          <p>
            {permission
              ? "Ask an authorized cashier or finance user to record collected funds. Do not work around permissions."
              : "Do not record the same payment again until you check whether a linked receipt already exists."}
          </p>
        </aside>
        <button
          type="button"
          className="sales-v2-record-option"
          onClick={permission ? onHistory : onBack}
        >
          <span>
            {permission ? "View existing payment history" : "Back to invoice"}
          </span>
          <span aria-hidden="true">›</span>
        </button>
        <p className="tf-payment-safeguard-note">
          No new receipt or invoice is created on this screen.
        </p>
        {checkedAbsent ? (
          <p role="status">
            The latest authorised read found no completed original operation.
            Retry sends that same saved request, not a new payment.
          </p>
        ) : null}
        {checking ? <p role="status">Checking the original payment…</p> : null}
        {!permission &&
        error &&
        !/Result uncertain|network|previous operation needs reconciliation/i.test(
          error,
        ) ? (
          <p role="alert">{error}</p>
        ) : null}
      </div>
      <footer className="sales-v2-service-record-footer sales-v2-record-task-footer">
        <strong>
          {permission
            ? "Collection not recorded"
            : `${reference} · confirmation pending`}
        </strong>
        <Button
          variant="primary"
          disabled={checking}
          onClick={permission ? onBack : () => void check()}
        >
          {permission
            ? "Back to invoice"
            : checkedAbsent
              ? "Retry same operation"
              : "Check recorded payments"}
        </Button>
        <small>
          {permission
            ? "No receipt, payment, invoice or inventory changed."
            : "An unknown response is not proof of failure."}
        </small>
      </footer>
    </section>
  );
}
