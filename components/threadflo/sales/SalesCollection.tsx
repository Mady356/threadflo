"use client";
import type { VisitRecord } from "@/lib/threadflo/sales-visit";
import { Button, money } from "../ui";
export function SalesCollection({
  record,
  selected,
  setSelected,
  payment,
  save,
  busy,
}: {
  record: VisitRecord;
  selected: Record<string, number>;
  setSelected: (v: Record<string, number>) => void;
  payment: () => void;
  save: () => void;
  busy: boolean;
}) {
  const eligible = (record.lines || []).filter(
    (l) => Number(l.quantity) > Number(l.handed) && l.readiness === "Ready",
  );
  const due = Math.max(0, record.total - record.returned - record.paid);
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
