"use client";

import { Button, TaskHeader } from "../ui";
import "./invoice-safeguard.css";

/** T28: only a definitive read/first-attempt denial may use this state.
 * Ambiguous financial writes must retain their original recovery task. This
 * view does not clear storage, submit an approval, or change permissions. */
export function SalesPermissionRequired({
  onBack,
  onInvoices,
}: {
  onBack: () => void;
  onInvoices: () => void;
}) {
  return (
    <section className="tf-invoice-safeguard" data-figma-node="2548:14072">
      <TaskHeader
        title="Permission required"
        context="Sales · issued invoice"
        onBack={onBack}
      />
      <div className="tf-invoice-safeguard-scroll">
        <h2>This action needs approval</h2>
        <p className="tf-invoice-safeguard-subtitle">
          You cannot change this financial record.
        </p>
        <div className="tf-invoice-safeguard-field">
          <small>Requested action</small>
          <strong>Amount correction</strong>
        </div>
        <div className="tf-invoice-safeguard-field">
          <small>Approver</small>
          <strong>Owner or authorized manager</strong>
        </div>
        <p className="tf-invoice-safeguard-note">
          The invoice and customer account are unchanged.
        </p>
      </div>
      <footer>
        <strong>No adjustment recorded</strong>
        <Button variant="primary" onClick={onInvoices}>
          Back to invoices
        </Button>
      </footer>
    </section>
  );
}
