"use client";
import type { VisitRecord } from "@/lib/threadflo/sales-visit";
import { Button, money } from "../ui";
import {invoiceBalance} from '@/lib/threadflo/sales-finance';
export function SalesCollection({
  record,
  selected,
  setSelected,
  payment,
  save,
  busy,
  updateAlteration,
}: {
  record: VisitRecord;
  selected: Record<string, number>;
  setSelected: (v: Record<string, number>) => void;
  payment: () => void;
  save: () => void;
  busy: boolean;
  updateAlteration: (lineId: string, status: string) => void;
}) {
  const eligible = (record.lines || []).filter(
    (l) => Number(l.quantity) > Number(l.handed) && l.readiness === "Ready",
  );
  const due = invoiceBalance(record);
  return (
    <fieldset disabled={busy}>
      <p>What is being handed over now?</p>
      <Button
        onClick={() =>
          setSelected(
            Object.fromEntries(
              eligible.map((l) => [
                l.id,
                Number(l.quantity) - Number(l.handed),
              ]),
            ),
          )
        }
      >
        Select all ready ({eligible.length})
      </Button>
      {record.lines?.map((l) => {
        const open = Number(l.quantity) - Number(l.handed),
          ready = eligible.some((e) => e.id === l.id);
        return (
          <div className="sv-return-line" key={l.id}>
            <label>
              <input
                type="checkbox"
                checked={!!selected[l.id]}
                disabled={!ready}
                onChange={(e) =>
                  setSelected({
                    ...selected,
                    [l.id]: e.target.checked ? open : 0,
                  })
                }
              />
              {l.snapshot.name}
            </label>
            <p>
              {open <= 0
                ? "Already collected"
                : l.readiness || "Awaiting readiness confirmation"}
            </p>
            {open > 0 && l.task_id && !l.production_job_id ? (
              <label>
                Alteration status
                <select value={l.alterationStatus === "open" ? "not_started" : l.alterationStatus || "not_started"}
                  onChange={(e) => updateAlteration(l.id, e.target.value)}>
                  <option value="not_started">Not started</option>
                  <option value="in_progress">In progress</option>
                  <option value="ready">Ready for collection</option>
                </select>
              </label>
            ) : null}
            {selected[l.id] > 0 ? (
              <label>
                Quantity to hand over
                <input
                  type="number"
                  min="0"
                  max={open}
                  value={selected[l.id]}
                  onChange={(e) =>
                    setSelected({ ...selected, [l.id]: Number(e.target.value) })
                  }
                />
              </label>
            ) : null}
          </div>
        );
      })}
      {due > 0 ? (
        <p className="sv-notice">
          {money(due)} still due on this sale. Recording collection does not
          record payment.
        </p>
      ) : null}
      <div className="sv-preview">
        <h3>This will record</h3>
        <p>
          Only the selected quantities handed over. No receipt or additional
          sale.
        </p>
      </div>
      <div className="sv-actions">
        <Button onClick={payment}>Record payment first</Button>
        <Button
          variant="primary"
          disabled={!Object.values(selected).some((n) => n > 0)}
          onClick={save}
        >
          Record handover
        </Button>
      </div>
    </fieldset>
  );
}
