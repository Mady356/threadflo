"use client";
import { useId, useState } from "react";
import { Button, EditableField, Sheet } from "../ui";

const common = ["Incorrect goods", "Damaged goods"];
const suggested = ["Short length", "Sent more than ordered", "Other"];

export function PurchaseReturnReason({
  value,
  onSave,
  onClose,
}: {
  value: string;
  onSave: (reason: string) => void;
  onClose: () => void;
}) {
  const [custom, setCustom] = useState(false);
  const [draft, setDraft] = useState(common.includes(value) ? "" : value);
  const suggestions = useId();
  return (
    <div
      className="purchase-return-reason-overlay"
      data-figma-node={custom ? "2873:92447" : "2873:92431"}
    >
      <Sheet
        compact
        title="Return reason"
        headerAction={<span aria-hidden="true" />}
        onClose={onClose}
      >
        {custom ? (
          <>
            <EditableField label="Reason">
              <input
                aria-label="Reason"
                value={draft}
                maxLength={2400}
                list={suggestions}
                onChange={(e) => setDraft(e.target.value)}
              />
            </EditableField>
            <datalist id={suggestions}>
              {suggested.map((reason) => (
                <option key={reason} value={reason} />
              ))}
            </datalist>
            <Button
              variant="primary"
              disabled={!draft.trim()}
              onClick={() => onSave(draft.trim())}
            >
              Use reason
            </Button>
          </>
        ) : (
          <>
            {common.map((reason) => (
              <button
                type="button"
                className="purchase-sheet-row"
                key={reason}
                aria-pressed={reason === value}
                onClick={() => onSave(reason)}
              >
                {reason}
              </button>
            ))}
            <button type="button" className="purchase-sheet-row" onClick={() => setCustom(true)}>Other reason</button>
          </>
        )}
        <Button onClick={onClose}>Cancel</Button>
      </Sheet>
    </div>
  );
}
