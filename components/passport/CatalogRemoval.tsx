"use client";
import { useEffect, useState } from "react";
import { Trash2 } from "lucide-react";
import { captureJSON } from "@/lib/smart-capture/client";
import { useConfirmationFocus } from "@/components/threadflo/purchase-entry/useConfirmationFocus";
import "@/components/threadflo/purchase-entry/purchase-entry.css";
export function CatalogRemoval({
  id,
  name,
  onClose,
}: {
  id: string;
  name: string;
  onClose: () => void;
}) {
  const [state, setState] = useState<{
      eligible?: boolean;
      action?: string;
      reason?: string;
      removed?: boolean;
    } | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  useConfirmationFocus("remove-catalog-title", onClose, busy);
  useEffect(() => {
    let active = true;
    void captureJSON(`/api/products/${id}/catalog-lifecycle`)
      .then((r) => {
        if (active) setState(r);
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [id]);
  return (
    <div className="pe-modal-backdrop">
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="remove-catalog-title"
        className="pe-confirm pe-design"
      >
        <span className="pe-danger-icon">
          <Trash2 />
        </span>
        <h2 id="remove-catalog-title">
          {state?.removed
            ? "Removed from active catalogue"
            : state?.action === "discard"
              ? "Delete unused item?"
              : "Archive product?"}
        </h2>
        <strong>{name}</strong>
        <p>
          {error ||
            state?.reason ||
            (!state
              ? "Checking stock, allocations and history…"
              : "Existing transactions, identity and shared photos are retained. This removes the catalogue entry, not historical records.")}
        </p>
        {state?.reason ? (
          <a href={`/products/${id}`}>View stock and history</a>
        ) : null}
        <div className="pe-actions">
          <button
            autoFocus
            disabled={busy}
            className="pe-secondary"
            onClick={onClose}
          >
            {state?.removed ? "Done" : "Cancel"}
          </button>
          {!state?.removed ? (
            <button
              className="pe-danger"
              disabled={!state?.eligible || busy}
              onClick={() => {
                setBusy(true);
                void captureJSON(`/api/products/${id}/catalog-lifecycle`, {})
                  .then((r) => {
                    setState(r);
                    if (r.removed)
                      window.dispatchEvent(
                        new CustomEvent("passport-reviewed", {
                          detail: { productId: id },
                        }),
                      );
                  })
                  .catch((e) => setError(e.message))
                  .finally(() => setBusy(false));
              }}
            >
              {busy
                ? "Saving…"
                : state?.action === "discard"
                  ? "Delete item"
                  : "Archive product"}
            </button>
          ) : null}
        </div>
      </section>
    </div>
  );
}
