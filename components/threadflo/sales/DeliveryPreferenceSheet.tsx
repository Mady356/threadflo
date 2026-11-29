"use client";
import { useRef, useState } from "react";
import { Button, RecordIdentity } from "../ui";
import { FullScreenTask } from "../FullScreenTask";

/** Changes remain local until Save preference succeeds. */
export function DeliveryPreferenceSheet({
  orderReference,
  preference,
  locked,
  busy,
  close,
  save,
}: {
  orderReference: string;
  preference: "together" | "partial";
  locked: boolean;
  busy: boolean;
  close: () => void;
  save: (preference: "together" | "partial") => void;
}) {
  const [draft, setDraft] = useState(preference),
    group = useRef<HTMLDivElement>(null);
  return (
    <FullScreenTask
      title="Delivery preference"
      context={orderReference}
      node="2957:28975"
      className="checkout-native-task order-preference-task"
      onBack={close}
      locked={busy}
      footer={
        <>
          <Button
            variant="primary"
            disabled={locked}
            loading={busy}
            onClick={() => save(draft)}
          >
            Save preference
          </Button>
          <Button variant="secondary" disabled={busy} onClick={close}>
            Cancel
          </Button>
        </>
      }
    >
      <div
        className="order-preference-options"
        role="radiogroup"
        aria-label="Delivery preference"
        ref={group}
      >
        {(["together", "partial"] as const).map((value) => (
          <button
            type="button"
            role="radio"
            aria-checked={draft === value}
            tabIndex={draft === value ? 0 : -1}
            key={value}
            disabled={locked}
            onClick={() => setDraft(value)}
            onKeyDown={(event) => {
              if (
                locked ||
                !["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(
                  event.key,
                )
              )
                return;
              event.preventDefault();
              const next = value === "together" ? "partial" : "together";
              setDraft(next);
              group.current
                ?.querySelectorAll<HTMLButtonElement>('[role="radio"]')
                [next === "together" ? 0 : 1]?.focus();
            }}
          >
            <span className="order-choice-circle" aria-hidden="true" />
            <RecordIdentity
              name={
                value === "together"
                  ? "Deliver together"
                  : "Allow partial delivery"
              }
              detail={
                value === "together"
                  ? "Hold ready pieces until the whole order is ready."
                  : "Invoice and hand over eligible pieces separately."
              }
            />
          </button>
        ))}
      </div>
      <p className="checkout-note">
        Changing preference does not automatically release existing
        reservations.
      </p>
    </FullScreenTask>
  );
}
