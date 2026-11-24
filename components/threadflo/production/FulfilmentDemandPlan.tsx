"use client";
import { QuantityInput } from "../foundation";
import type { PlannedDemandRow } from "@/lib/production/demand-presentation";
import type { FulfilmentPlanningSource } from "@/lib/production/fulfilment-plan";
import "./fulfilment-plan.css";

/** F37/F38 is a distinct, source-fulfilment entry. O09 remains the direct
 * order-details entry. Both submit the same authoritative planning command. */
export function FulfilmentDemandPlan({
  rows,
  source,
  locked,
  onQuantity,
}: {
  rows: PlannedDemandRow[];
  source: FulfilmentPlanningSource;
  locked: boolean;
  onQuantity: (row: PlannedDemandRow, quantity: number) => void;
}) {
  const { order } = source.state,
    total = rows.reduce((sum, row) => sum + row.quantity, 0);
  return (
    <>
      <section className="fulfilment-plan-source">
        <p>
          From {order.reference} · {order.customer.name}
        </p>
        <small>Plan only what needs manufacturing</small>
      </section>
      <h2>Production requirements</h2>
      {source.excluded > 0 ? (
        <section className="fulfilment-plan-ready">
          <p>Ready-made · {source.excluded} pieces</p>
          <small>
            {source.alreadyAvailable
              ? "Already available · not included in Production"
              : "Not included in Production"}
          </small>
        </section>
      ) : null}
      {rows.map((row) => (
        <section className="fulfilment-plan-item" key={row.line.id}>
          <h3>{row.line.name}</h3>
          <small>
            {order.reference} · custom line
            {row.line.code ? ` · ${row.line.code}` : ""}
          </small>
          <QuantityInput
            label="Quantity to plan"
            aria-label={`Quantity to plan ${row.line.name}`}
            value={row.quantity}
            min={1}
            max={row.line.quantity}
            step={row.line.unit === "pcs" ? "1" : "0.001"}
            disabled={locked}
            onChange={(event) => onQuantity(row, Number(event.target.value))}
          />
          <small>
            {row.line.planned || 0} planned · {row.line.quantity} unplanned
          </small>
        </section>
      ))}
      <section className="fulfilment-plan-explanation">
        <p>
          Creates a Production Order for {total} custom{" "}
          {rows[0]?.line.unit === "pcs" ? "pieces" : rows[0]?.line.unit}.
        </p>
        <small>
          Work begins through Job Issue. Finished stock enters only through
          verified Job Receive; ready-made pieces are not included.
        </small>
      </section>
    </>
  );
}
