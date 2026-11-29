"use client";
import { useState } from "react";
import { FullScreenTask } from "../FullScreenTask";
import { Button, TaskHeader } from "../ui";
import "./payment-safeguard.css";

export function SalesPaymentSafeguard({
  permission,
  reference,
  context,
  tender,
  original,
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
  tender: string;
  original: string;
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
  if (!permission) {
    return (
      <FullScreenTask
        title="Check payment status"
        context={[reference, tender].filter(Boolean).join(" · ")}
        node="2959:31905"
        className="checkout-native-task"
        onBack={onBack}
        locked={checking}
        footer={
          <>
            <Button
              variant="primary"
              disabled={checking}
              onClick={() => void check()}
            >
              {checking
                ? "Checking…"
                : checkedAbsent
                  ? "Retry same operation"
                  : "Check payment status"}
            </Button>
            <Button variant="secondary" disabled={checking} onClick={onBack}>
              Back
            </Button>
          </>
        }
      >
        <p className="order-fulfilment-status">Could not confirm receipt</p>
        <div className="tf-review-value">
          <span>Original payment</span>
          <strong>{original || "Check original request"}</strong>
        </div>
        <p className="checkout-note">
          Check whether a receipt already exists. Do not record the same payment
          again before the outcome is known.
        </p>
        {checkedAbsent && (
          <p role="status">
            The latest authorised read found no completed original operation.
            Retry sends the same saved request.
          </p>
        )}
        {checking && <p role="status">Checking the original payment…</p>}
        {error &&
          !/Result uncertain|network|previous operation needs reconciliation/i.test(
            error,
          ) && <p role="alert">{error}</p>}
      </FullScreenTask>
    );
  }
  return (
    <section
      className="sales-v2-collection-task tf-payment-safeguard"
      data-figma-node="2475:10046"
    >
      <TaskHeader
        title="Payment access required"
        onBack={onBack}
        backLabel="Back to invoice"
        backIcon="invoice-wholesale"
      />
      <div className="sales-v2-collection-scroll tf-payment-safeguard-scroll">
        <span className="tf-payment-safety-icon" aria-hidden="true">
          <span>!</span>
        </span>
        <h2>You cannot record this payment</h2>
        <p className="tf-payment-safeguard-context">{context}</p>
        <section className="tf-payment-safeguard-reason">
          <h3>What happened</h3>
          <p>Your current access does not allow this receipt to be created.</p>
        </section>
        <aside>
          <h3>Before proceeding</h3>
          <p>
            Ask an authorized cashier or finance user to record collected funds.
            Do not work around permissions.
          </p>
        </aside>
        <button
          type="button"
          className="sales-v2-record-option"
          onClick={onHistory}
        >
          <span>View existing payment history</span>
          <span aria-hidden="true">›</span>
        </button>
        <p className="tf-payment-safeguard-note">
          No new receipt or invoice is created on this screen.
        </p>
      </div>
      <footer className="sales-v2-service-record-footer sales-v2-record-task-footer">
        <strong>Collection not recorded</strong>
        <Button variant="primary" onClick={onBack}>
          Back to invoice
        </Button>
        <small>No receipt, payment, invoice or inventory changed.</small>
      </footer>
    </section>
  );
}
