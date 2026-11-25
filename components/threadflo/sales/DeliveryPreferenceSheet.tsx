"use client";
import { useRef, useState } from "react";
import { Button, Sheet } from "../ui";

/** F02/F31: selecting is not saving. Existing Sheet/Action V2 plus the native
 * radio selection surface; no new action-button variant or downstream effect. */
export function DeliveryPreferenceSheet({
  preference,
  locked,
  busy,
  close,
  save,
}: {
  preference: "together" | "partial";
  locked: boolean;
  busy: boolean;
  close: () => void;
  save: (preference: "together" | "partial") => void;
}) {
  const [draft, setDraft] = useState(preference),
    group = useRef<HTMLDivElement>(null);
  const label =
    draft === "together" ? "deliver together" : "allow partial delivery";
  return (
    <div
      className="sales-v2-delivery-sheet"
      data-figma-node={draft === "together" ? "2470:8565" : "2471:9898"}
    >
      <Sheet
        title="Delivery preference"
        onClose={close}
        paused={busy}
        initialFocus="container"
        closeIconSrc="/approved/icons/fulfilment-close.svg"
      >
        <p className="sales-v2-delivery-caption">
          Choose how the customer wants to receive this order.
        </p>
        <div
          className="sales-v2-delivery-choices"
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
              <span className="sales-v2-delivery-radio" aria-hidden="true">
                {draft === value ? "●" : "○"}
              </span>
              <span>
                <strong>
                  {value === "together"
                    ? "Deliver together"
                    : "Allow partial delivery"}
                </strong>
                <small>
                  {value === "together"
                    ? "Hold ready items until the full order is ready."
                    : "Invoice and hand over eligible pieces separately."}
                </small>
              </span>
            </button>
          ))}
        </div>
        <Button
          variant="primary"
          disabled={locked}
          loading={busy}
          onClick={() => save(draft)}
        >
          Save · {label}
        </Button>
        <Button
          variant="navigation"
          className="tf-native-outline"
          disabled={busy}
          onClick={close}
        >
          Cancel
        </Button>
      </Sheet>
    </div>
  );
}
