"use client";

import { useState } from "react";
import type { SalesVisit } from "@/lib/threadflo/sales-visit";
import { visitTotals } from "@/lib/threadflo/sales-visit";
import { groupCartLines } from "@/lib/threadflo/sales-cart";
import { number } from "@/lib/threadflo/voucher-config";
import { Button, TaskHeader, money } from "../ui";
import "./invoice-safeguard.css";

/** T19: a check of the retained original request, never a second checkout. */
export function SalesInvoiceSafeguard({
  visit,
  error,
  unavailable,
  onBack,
  onCheck,
}: {
  visit: SalesVisit;
  error: string;
  unavailable: boolean;
  onBack: () => void;
  onCheck: () => void | Promise<unknown>;
}) {
  const [checking, setChecking] = useState(false);
  const quantity = visit.document.lines.reduce(
    (sum, line) => sum + number(line.qty),
    0,
  );
  const description = groupCartLines(visit.document.lines)
    .map((lines) => {
      const count = lines.reduce((sum, line) => sum + number(line.qty), 0);
      const name = lines[0].name;
      return `${count} ${name}${count !== 1 && !name.endsWith("s") ? "s" : ""}`;
    })
    .join(" + ");
  async function check() {
    if (checking) return;
    setChecking(true);
    try {
      await onCheck();
    } finally {
      setChecking(false);
    }
  }
  return (
    <section className="tf-invoice-safeguard" data-figma-node="2548:13711">
      <TaskHeader
        title="Check invoice status"
        context={`${visit.document.h.customer_name || "Walk-in"} · ${quantity} ${quantity === 1 ? "piece" : "pieces"}`}
        onBack={onBack}
        disabled={checking}
      />
      <div className="tf-invoice-safeguard-scroll">
        <h2>Was the invoice issued?</h2>
        <p className="tf-invoice-safeguard-subtitle">
          Confirmation was interrupted.
        </p>
        <div className="tf-invoice-safeguard-field">
          <small>Original checkout</small>
          <strong>
            {description} · {money(visitTotals(visit).net)}
          </strong>
        </div>
        <div className="tf-invoice-safeguard-field">
          <small>Request status</small>
          <strong>
            {checking ? "Checking saved invoice…" : "Not yet confirmed"}
          </strong>
        </div>
        <p className="tf-invoice-safeguard-note">
          Do not create a second invoice.
        </p>
        {unavailable && error ? (
          <p role="alert" className="tf-invoice-safeguard-error">
            {error}
          </p>
        ) : null}
        <p className="tf-invoice-safeguard-resume">
          If no invoice is found, resume the same request{" "}
          <span aria-hidden="true">›</span>
        </p>
      </div>
      <footer>
        <strong>Original checkout · status uncertain</strong>
        <Button
          variant="primary"
          disabled={checking}
          onClick={() => void check()}
        >
          Check saved invoice
        </Button>
      </footer>
    </section>
  );
}
