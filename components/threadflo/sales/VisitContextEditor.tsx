"use client";
import { useState } from "react";
import { VISIT_OPTIONS, type SalesVisit } from "@/lib/threadflo/sales-visit";
import { Button } from "../ui";
export function VisitContextEditor({
  visit,
  disabled,
  save,
  closeVisit,
}: {
  visit: SalesVisit;
  disabled: boolean;
  save: (context: SalesVisit["context"], reason: string) => void;
  closeVisit: (context: SalesVisit["context"], reason: string) => void;
}) {
  const [context, setContext] = useState(visit.context),
    [reason, setReason] = useState(visit.noPurchaseReason);
  return (
    <fieldset disabled={disabled}>
      <p>
        Occasion and recipient for this visit only. Separate from catalogue
        filters.
      </p>
      {(["occasion", "buyingFor"] as const).map((key) => (
        <div className="sv-choice" key={key}>
          <label>{key === "occasion" ? "Occasion" : "Buying for"}</label>
          <div>
            {VISIT_OPTIONS[key].map((value) => (
              <button
                key={value}
                aria-pressed={context[key] === value}
                onClick={() =>
                  setContext((c) => ({
                    ...c,
                    [key]: c[key] === value ? "" : value,
                  }))
                }
              >
                {value}
              </button>
            ))}
          </div>
        </div>
      ))}
      <label>
        Note
        <textarea
          value={context.note || ""}
          onChange={(e) => setContext((c) => ({ ...c, note: e.target.value }))}
        />
      </label>
      <h3>End this visit without a sale</h3>
      <p>Keeps liked and rejected items. Reason is optional.</p>
      <div className="sv-filters">
        {["Price", "Will come back", "Didn't find style", "Not recorded"].map(
          (value) => (
            <button
              key={value}
              aria-pressed={reason === value}
              onClick={() => setReason(value)}
            >
              {value}
            </button>
          ),
        )}
      </div>
      <Button onClick={() => closeVisit(context, reason)}>
        No purchase today
      </Button>
      <Button variant="primary" onClick={() => save(context, reason)}>
        Save
      </Button>
    </fieldset>
  );
}
