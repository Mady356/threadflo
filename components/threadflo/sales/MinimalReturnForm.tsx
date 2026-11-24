"use client";
import { useState, type Dispatch, type SetStateAction } from "react";
import { Button, Sheet, TaskHeader, money } from "../ui";
import type { VisitRecord } from "@/lib/threadflo/sales-visit";
import "./sales-v2.css";
type Selection = Record<
  string,
  {
    quantity: number;
    condition: string;
    disposition?: string;
    checked?: boolean;
  }
>;
/** Canonical minimal Return V2. Selection is a draft only; its existing
 * source-invoice command owns stock, credit, actual refunds and replay. */
export function MinimalReturnForm(p: {
  record: VisitRecord;
  selected: Selection;
  setSelected: Dispatch<SetStateAction<Selection>>;
  locations: { id: string; name: string }[];
  location: string;
  setLocation: (id: string) => void;
  amount: number;
  outcome: string;
  setOutcome: (value: string) => void;
  method: string;
  setMethod: (value: string) => void;
  actualRefund: boolean;
  setActualRefund: (value: boolean) => void;
  refundReference: string;
  setRefundReference: (value: string) => void;
  refundSent: boolean;
  setRefundSent: (value: boolean) => void;
  busy: boolean;
  locked: boolean;
  recoveryBlocked?: boolean;
  canReturn: boolean;
  error: string;
  valueIssue?: string;
  recover: () => void;
  retry: () => void;
  review: boolean;
  setReview: (value: boolean) => void;
  confirm: () => void;
}) {
  const [payment, setPayment] = useState(false),
    [picking, setPicking] = useState(false);
  const selected = Object.entries(p.selected).filter(([, v]) => v.quantity > 0),
    locked = p.busy || p.locked || !p.canReturn;
  const available = (p.record.lines || []).filter(
    (l) => Math.min(l.quantity - l.returned, l.handed - l.returned) > 0,
  );
  const quantity = selected.reduce((n, [, v]) => n + v.quantity, 0),
    locationName =
      p.locations.find((l) => l.id === p.location)?.name || "Choose location";
  const valid =
    quantity > 0 &&
    !p.valueIssue &&
    !(p.amount === 0 && p.outcome === "Exchange") &&
    selected.every(([id, v]) => {
      const source = available.find((l) => l.id === id);
      return (
        source &&
        v.quantity > 0 &&
        Number.isInteger(v.quantity) &&
        v.quantity <=
          Math.min(
            source.quantity - source.returned,
            source.handed - source.returned,
          ) &&
        v.condition
      );
    }) &&
    (p.amount === 0 ||
      !p.actualRefund ||
      p.outcome !== "Refund" ||
      (p.refundSent && p.refundReference.trim()));
  const label =
    p.outcome === "Store credit"
      ? "Store credit"
      : p.outcome === "Exchange"
        ? "Exchange"
        : p.outcome === "Balance adjustment"
          ? "Balance adjustment"
          : p.actualRefund
            ? p.method
            : "Later";
  return (
    <section
      className="sales-v2-return"
      data-figma-node={selected.length ? "2515:10709" : "2515:10684"}
    >
      <TaskHeader
        title={p.outcome === "Exchange" ? "Exchange item" : "Return goods"}
        context={`${p.record.invoice_number || "Original invoice"} · ${String(p.record.document.document.h.customer_name || "Walk-in")}`}
        back={`/sales?visit=${p.record.id}`}
        disabled={p.busy}
      />
      <div className="sales-v2-return-scroll">
        {p.error ? (
          <div className="sales-v2-warning" role="alert">
            {p.error}
          </div>
        ) : null}
        {p.valueIssue ? (
          <p role="alert" className="sales-v2-warning">
            {p.valueIssue}
          </p>
        ) : null}
        {quantity > 0 && p.amount === 0 && !p.valueIssue ? (
          <p role="status">
            These units have already been credited. Their physical return
            creates no new refund or credit.
          </p>
        ) : null}
        {quantity > 0 && p.amount === 0 && p.outcome === "Exchange" ? (
          <Button
            variant="navigation"
            disabled={locked}
            onClick={() => p.setOutcome("Refund")}
          >
            Record physical return without exchange credit
          </Button>
        ) : null}
        {p.locked ? (
          <div className="sales-v2-warning" role="status">
            Check the original return before making another.
            <Button disabled={p.busy} onClick={p.recover}>
              Check saved return
            </Button>
            <Button disabled={p.busy || p.recoveryBlocked} onClick={p.retry}>
              Retry same return
            </Button>
          </div>
        ) : null}
        {!p.canReturn ? (
          <p role="status">A manager must authorise this return.</p>
        ) : null}
        <h2>Items being returned</h2>
        {selected.map(([id, v]) => {
          const source = p.record.lines?.find((l) => l.id === id);
          if (!source) return null;
          return (
            <div key={id} className="sales-v2-return-selected">
              <div className="sales-v2-return-item">
                <div>
                  <strong>{source.snapshot.name}</strong>
                  <small>
                    {source.snapshot.pieceColour || source.snapshot.variant} ·{" "}
                    {source.quantity} sold ·{" "}
                    {money(source.total / source.quantity)} each
                  </small>
                  <button
                    disabled={locked}
                    onClick={() =>
                      p.setSelected((old) => {
                        const next = { ...old };
                        delete next[id];
                        return next;
                      })
                    }
                  >
                    Remove
                  </button>
                </div>
                <label>
                  <span>Return</span>
                  <input
                    aria-label={`Return quantity · ${source.snapshot.name}`}
                    type="number"
                    inputMode="numeric"
                    min="1"
                    max={Math.min(
                      source.quantity - source.returned,
                      source.handed - source.returned,
                    )}
                    value={v.quantity}
                    disabled={locked}
                    onChange={(e) =>
                      p.setSelected((old) => ({
                        ...old,
                        [id]: { ...v, quantity: Number(e.target.value) },
                      }))
                    }
                  />
                </label>
              </div>
              <h3>Condition</h3>
              <div
                className="sales-v2-return-condition"
                role="group"
                aria-label={`Condition · ${source.snapshot.name}`}
              >
                {["Saleable", "Not saleable"].map((condition) => (
                  <button
                    key={condition}
                    disabled={locked}
                    aria-pressed={
                      condition === "Saleable"
                        ? v.condition === "Sellable"
                        : v.condition === "Damaged"
                    }
                    onClick={() =>
                      p.setSelected((old) => ({
                        ...old,
                        [id]: {
                          ...v,
                          condition:
                            condition === "Saleable" ? "Sellable" : "Damaged",
                          disposition:
                            condition === "Saleable"
                              ? "Back to sale"
                              : "Hold for check",
                          checked: condition === "Saleable",
                        },
                      }))
                    }
                  >
                    {condition}
                  </button>
                ))}
              </div>
            </div>
          );
        })}
        {!selected.length ||
        available.some((l) => !p.selected[l.id]?.quantity) ? (
          <Button
            variant="navigation"
            aria-label="Add to return"
            disabled={locked || !available.length}
            onClick={() => {
              const remaining = available.filter(
                (l) => !p.selected[l.id]?.quantity,
              );
              if (remaining.length === 1)
                p.setSelected((old) => ({
                  ...old,
                  [remaining[0].id]: {
                    quantity: 1,
                    condition: "",
                    disposition: "Hold for check",
                    checked: false,
                  },
                }));
              else setPicking(true);
            }}
          >
            + Add
          </Button>
        ) : null}
        {selected.some(([, v]) => v.disposition === "Hold for check") ? (
          <p className="sales-v2-caption">
            QC hold · owner approval required before availability.
          </p>
        ) : null}
        {!available.length ? (
          <p>No handed-over pieces remain eligible for return.</p>
        ) : null}
        <label className="sales-v2-return-datum">
          <span>Location</span>
          <select
            aria-label="Receiving location"
            disabled={locked}
            value={p.location}
            onChange={(e) => p.setLocation(e.target.value)}
          >
            {!p.locations.some((l) => l.id === p.location) ? (
              <option value="">Choose location</option>
            ) : null}
            {p.locations.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </label>
        <div className="sales-v2-return-datum">
          <span>
            {p.amount === 0 || p.outcome === "Exchange"
              ? "Return value"
              : "Refund"}
          </span>
          <strong>{money(p.amount)}</strong>
        </div>
        <button
          className="sales-v2-return-datum"
          disabled={locked || p.amount === 0}
          onClick={() => setPayment(true)}
        >
          <span>Payment</span>
          <strong>{p.amount === 0 ? "Not applicable" : `${label} ›`}</strong>
        </button>
        {p.amount > 0 && p.actualRefund && p.outcome === "Refund" ? (
          <>
            <label className="sales-v2-correction-reason">
              <span>Payment reference</span>
              <input
                aria-label="Refund payment reference"
                disabled={locked}
                value={p.refundReference}
                maxLength={200}
                onChange={(e) => p.setRefundReference(e.target.value)}
              />
            </label>
            <label className="sales-v2-checkbox">
              <input
                type="checkbox"
                checked={p.refundSent}
                disabled={locked}
                onChange={(e) => p.setRefundSent(e.target.checked)}
              />
              Refund actually sent
            </label>
          </>
        ) : null}
      </div>
      <footer className="sales-v2-return-footer">
        <strong>
          {quantity} {quantity === 1 ? "piece" : "pieces"} · {money(p.amount)}
        </strong>
        <Button
          variant="primary"
          disabled={locked || !valid || !p.location}
          onClick={() => p.setReview(true)}
        >
          {p.outcome === "Exchange" ? "Choose replacement" : "Review return"}
        </Button>
      </footer>
      {picking ? (
        <Sheet title="Original invoice items" onClose={() => setPicking(false)}>
          {available.map((l) => (
            <Button
              key={l.id}
              disabled={Boolean(p.selected[l.id]?.quantity)}
              onClick={() => {
                p.setSelected((old) => ({
                  ...old,
                  [l.id]: {
                    quantity: 1,
                    condition: "",
                    disposition: "Hold for check",
                    checked: false,
                  },
                }));
                setPicking(false);
              }}
            >
              {l.snapshot.name} ·{" "}
              {Math.min(l.quantity - l.returned, l.handed - l.returned)}{" "}
              eligible
            </Button>
          ))}
        </Sheet>
      ) : null}
      {payment ? (
        <Sheet title="Refund payment" onClose={() => setPayment(false)}>
          {["Later", "Cash", "UPI", "Bank transfer", "Store credit"].map(
            (option) => (
              <Button
                key={option}
                disabled={option === "Store credit" && !p.record.customer_id}
                onClick={() => {
                  p.setOutcome(
                    option === "Store credit" ? "Store credit" : "Refund",
                  );
                  p.setActualRefund(
                    !["Later", "Store credit"].includes(option),
                  );
                  if (!["Later", "Store credit"].includes(option))
                    p.setMethod(option);
                  setPayment(false);
                }}
              >
                {option}
              </Button>
            ),
          )}
        </Sheet>
      ) : null}
      {p.review ? (
        <div className="sales-v2-return-review">
          <Sheet
            title="Review return"
            paused={p.busy}
            onClose={() => p.setReview(false)}
          >
            <div className="sales-v2-return-review-card">
              {selected.map(([id, v]) => (
                <div key={id}>
                  <strong>
                    {p.record.lines?.find((l) => l.id === id)?.snapshot.name}
                  </strong>
                  <small>
                    {v.quantity} {v.quantity === 1 ? "piece" : "pieces"}
                  </small>
                  <p>
                    <span>Condition</span>
                    <strong>
                      {v.disposition === "Back to sale"
                        ? "Saleable"
                        : "QC hold"}
                    </strong>
                  </p>
                </div>
              ))}
              <p>
                <span>Location</span>
                <strong>{locationName}</strong>
              </p>
              <p>
                <span>
                  {p.amount === 0
                    ? "Return value"
                    : p.actualRefund && p.outcome === "Refund"
                      ? "Refund recorded"
                      : p.outcome === "Store credit"
                        ? "Store credit"
                        : "Refund due"}
                </span>
                <strong>{money(p.amount)}</strong>
              </p>
            </div>
            <Button
              variant="primary"
              disabled={locked || !valid}
              onClick={p.confirm}
            >
              Confirm return
            </Button>
            <small>
              {p.amount === 0
                ? "Physical return only. No new refund or credit."
                : p.outcome === "Store credit"
                  ? "Customer credit, not a cash refund."
                  : p.actualRefund
                    ? `${p.method} · ${p.refundReference}`
                    : "Refund can be paid later."}
            </small>
          </Sheet>
        </div>
      ) : null}
    </section>
  );
}
