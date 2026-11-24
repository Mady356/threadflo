"use client";
import { useState } from "react";
import type { SalesOrder } from "@/lib/threadflo/sales-order";
import { accountingToday } from "@/lib/threadflo/accounting-date";
import { Sheet, Button, Field } from "../ui";
/** Composes existing form controls. Staging is not a receipt: the explicit
 * order save submits this together with demand in one atomic server request. */
export function InitialOrderAdvance({
  value,
  busy,
  close,
  stage,
}: {
  value: SalesOrder["initialAdvance"];
  busy: boolean;
  close: () => void;
  stage: (value: SalesOrder["initialAdvance"]) => void;
}) {
  const [amount, setAmount] = useState(value ? String(value.amount) : ""),
    [method, setMethod] = useState(value?.method || "UPI"),
    [reference, setReference] = useState(value?.reference || ""),
    [received, setReceived] = useState(Boolean(value?.received)),
    [date, setDate] = useState(value?.date || accountingToday()),
    valid =
      amount.trim() !== "" &&
      Number.isFinite(Number(amount)) &&
      Number(amount) > 0 &&
      Number(amount) <= 9999999999.99 &&
      Math.abs(Number(amount) * 100 - Math.round(Number(amount) * 100)) <
        1e-6 &&
      reference.length <= 200 &&
      received &&
      /^\d{4}-\d{2}-\d{2}$/.test(date) &&
      Number.isFinite(Date.parse(date)) &&
      new Date(date).toISOString().slice(0, 10) === date &&
      date <= accountingToday();
  return (
    <Sheet
      title="Record order advance"
      onClose={close}
      paused={busy}
      initialFocus="container"
    >
      <div className="sales-v2-initial-advance-fields">
        <Field
          label="Amount actually received"
          value={amount}
          type="number"
          onChange={(v) => setAmount(String(v))}
        />
        <Field
          label="Payment method"
          value={method}
          options={["Cash", "UPI", "Bank transfer", "Card"].map((value) => ({
            value,
            label: value,
          }))}
          onChange={(v) => setMethod(v as typeof method)}
        />
        <Field
          label="Payment reference (optional)"
          value={reference}
          onChange={(v) => setReference(String(v))}
        />
        <Field
          label="Actual receipt date"
          type="date"
          value={date}
          onChange={(v) => setDate(String(v))}
        />
        <label className="sales-v2-checkbox">
          <input
            type="checkbox"
            checked={received}
            disabled={busy}
            onChange={(e) => setReceived(e.target.checked)}
          />
          I confirm this money was actually received.
        </label>
        <p className="sales-v2-caption">
          These details stay in the draft until Save sales order. Confirmation
          records one customer advance, not an invoice or stock movement.
        </p>
      </div>
      <Button
        variant="primary"
        disabled={busy || !valid}
        onClick={() => {
          stage({
            amount: Number(amount),
            method,
            reference: reference.trim(),
            date,
            received: true,
          });
          close();
        }}
      >
        Use advance on this order
      </Button>
      {value ? (
        <Button
          disabled={busy}
          onClick={() => {
            stage(undefined);
            close();
          }}
        >
          Remove draft advance
        </Button>
      ) : null}
    </Sheet>
  );
}
