"use client";

import { useState } from "react";
import type { SalesVisit } from "@/lib/threadflo/sales-visit";
import { visitTotals } from "@/lib/threadflo/sales-visit";
import { groupCartLines } from "@/lib/threadflo/sales-cart";
import { number } from "@/lib/threadflo/voucher-config";
import { Button, TaskHeader, money } from "../ui";
import { PrimaryActionBar } from "../foundation";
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
    <section
      className="tf-invoice-safeguard"
      data-figma-node="2956:29151"
      aria-label="Original invoice confirmation"
    >
      <TaskHeader
        title="Check invoice status"
        context={`Checkout · ${money(visitTotals(visit).net)}`}
        onBack={onBack}
        backDisabled={checking}
      />
      <div className="tf-invoice-safeguard-scroll">
        <p className="tf-invoice-safeguard-status" role="status" data-attention>
          Connection lost while issuing
        </p>
        <div className="tf-review-value">
          <span>Items</span>
          <span>{description}</span>
        </div>
        <div className="tf-review-value">
          <span>Invoice</span>
          <span>{checking ? "Checking saved invoice…" : "Not sure if it was issued"}</span>
        </div>
        <p className="tf-invoice-safeguard-note">
          We could not confirm this invoice was issued. Check before trying
          again, so the customer is not billed twice.
        </p>
        {unavailable && error ? (
          <p role="alert" className="tf-invoice-safeguard-error">
            {error}
          </p>
        ) : null}
      </div>
      <PrimaryActionBar flow>
        <Button
          variant="primary"
          disabled={checking}
          onClick={() => void check()}
        >
          Check invoice status
        </Button>
        <Button disabled={checking} onClick={onBack}>
          Back
        </Button>
      </PrimaryActionBar>
    </section>
  );
}
