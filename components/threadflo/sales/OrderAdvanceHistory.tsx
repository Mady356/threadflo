"use client";

import { shortRefs } from "@/lib/threadflo/short-reference";
import { useState } from "react";
import type { AdvanceManagementState } from "@/lib/threadflo/sales-advance-management";
import { quantityUnit } from "@/lib/threadflo/quantity-unit";
import { Button, DirectoryRecord, money } from "../ui";

export function OrderAdvanceHistory({
  data,
  loading,
  onMore,
}: {
  data: AdvanceManagementState;
  loading: boolean;
  onMore: () => void;
}) {
  const [expanded, setExpanded] = useState("");
  const [allocation, setAllocation] = useState("");
  const applied = data.events.filter((event) => event.kind === "applied");
  const ordered = new Map<string, number>();
  for (const line of data.order.lines) {
    const unit = quantityUnit(line.unit);
    ordered.set(unit, (ordered.get(unit) || 0) + line.quantity);
  }
  const allocations = applied.reduce(
    (total, event) => total + Math.round(event.amount * 100),
    0,
  );
  return (
    <div className="advance-ledger-content">
      <dl
        className="advance-ledger-summary"
        aria-label="Original advance balance"
      >
        <div>
          <dt>Available unapplied advance</dt>
          <dd>{money(data.remaining)}</dd>
        </div>
        <div>
          <dt>Collected</dt>
          <dd>{money(data.received)}</dd>
        </div>
        {applied.map((event) => (
          <div key={event.id} className="advance-allocation">
            <dt>
              <button
                type="button"
                aria-expanded={allocation === event.id}
                onClick={() =>
                  setAllocation(allocation === event.id ? "" : event.id)
                }
              >
                Applied to {event.reference}
              </button>
            </dt>
            <dd>
              {money(event.amount)}
              {allocation === event.id && (
                <p className="advance-ledger-detail">
                  {Object.entries(event.quantities)
                    .map(([unit, qty]) => `${qty} ${unit}`)
                    .join(" · ")}
                  {event.remainingAfter !== null &&
                    ` · ${money(event.remainingAfter)} still available`}
                </p>
              )}
            </dd>
          </div>
        ))}
        {allocations !== Math.round(data.applied * 100) && (
          <div>
            <dt>Total applied</dt>
            <dd>{money(data.applied)}</dd>
          </div>
        )}
      </dl>
      <h2>Activity</h2>
      {data.events.map((event) => {
        const receipt = event.kind === "received";
        const ordinal =
          event.invoiceOrdinal === 1
            ? "First"
            : event.invoiceOrdinal === 2
              ? "Second"
              : "Linked";
        const invoiced = new Map<string, number>();
        for (const [unit, count] of Object.entries(event.quantities)) {
          const key = quantityUnit(unit);
          invoiced.set(key, (invoiced.get(key) || 0) + count);
        }
        const partial = !receipt && invoiced.size > 0 && [...ordered].some(
          ([unit, count]) => (invoiced.get(unit) || 0) < count,
        );
        const detail = receipt
          ? `From ${shortRefs(data.order.reference)}`
          : `${ordinal} ${partial ? "partial invoice" : "invoice"}`;
        return (
          <div key={event.id} className="advance-ledger-entry">
            <DirectoryRecord
              name={
                receipt ? "Advance received" : `Applied to ${event.reference}`
              }
              detail={detail}
              value={(receipt ? "+" : "−") + money(event.amount)}
              href={receipt ? undefined : `/sales?visit=${event.visitId}`}
              onClick={
                receipt
                  ? () => setExpanded(expanded === event.id ? "" : event.id)
                  : undefined
              }
            />
            {receipt && expanded === event.id && (
              <p className="advance-ledger-detail">
                {[event.date, event.method, event.reference]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            )}
          </div>
        );
      })}
      {!data.events.length && (
        <p className="advance-note">
          No advance activity recorded for this order.
        </p>
      )}
      {data.next !== null && (
        <Button disabled={loading} onClick={onMore}>
          Show more advance events
        </Button>
      )}
    </div>
  );
}
