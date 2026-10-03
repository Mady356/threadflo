"use client";
import { useEffect, useRef, useState } from "react";
import { Trash2 } from "lucide-react";
import { captureJSON } from "@/lib/smart-capture/client";
import { useConfirmationFocus } from "./useConfirmationFocus";
export function DiscardDraft({
  draftKey,
  id,
  label,
  onClose,
  onDone,
}: {
  draftKey: string;
  id: string;
  label: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const [eligible, setEligible] = useState(false),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [deletePhotos, setDeletePhotos] = useState(false),
    [cleanup, setCleanup] = useState<{
      status: string;
      photos?: number;
      error?: string;
    } | null>(null);
  useConfirmationFocus("discard-title", cleanup ? onDone : onClose, busy);
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    let active = true;
    void captureJSON("/api/purchase-invoices/discard", {
      key: draftKey,
      id,
      check: true,
    })
      .then((r) => {
        if (active) {
          if (r.discarded) done.current();
          else setEligible(r.eligible === true);
        }
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [draftKey, id]);
  async function discard() {
    setBusy(true);
    try {
      const result = await captureJSON("/api/purchase-invoices/discard", {
        key: draftKey,
        id,
        deletePhotos,
      });
      window.dispatchEvent(
        new CustomEvent("purchase-draft-discarded", {
          detail: { key: draftKey },
        }),
      );
      try {
        localStorage.removeItem(draftKey);
        sessionStorage.removeItem(draftKey);
      } catch {
        /* Server discard is authoritative; browser storage failure must not report a failed deletion. */
      }
      if (result.cleanup)
        setCleanup(
          result.cleanup as { status: string; photos?: number; error?: string },
        );
      else onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Draft was not discarded.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="pe-modal-backdrop">
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="discard-title"
        className="pe-confirm pe-design"
      >
        <span className="pe-danger-icon">
          <Trash2 />
        </span>
        <h2 id="discard-title">
          {cleanup ? "Draft deleted" : "Delete this purchase draft?"}
        </h2>
        <strong>{label}</strong>
        {cleanup ? (
          <p role="status">
            {cleanup.error ||
              (cleanup.status === "completed"
                ? `${cleanup.photos || 0} draft-only photo(s) permanently deleted. Shared photos and the invoice are retained.`
                : "Draft-only photo cleanup is running separately. You can leave; check again if cleanup needs retrying.")}
          </p>
        ) : eligible ? (
          <p>
            This removes this draft from active purchases. No stock or
            accounting entries have been posted. Existing products and shared
            photos will not be deleted.
          </p>
        ) : (
          <p role="status">{error || "Checking current purchase state…"}</p>
        )}
        {eligible && error ? <p role="alert">{error}</p> : null}
        {eligible && !cleanup ? (
          <label>
            <input
              type="checkbox"
              checked={deletePhotos}
              disabled={busy}
              onChange={(e) => setDeletePhotos(e.target.checked)}
            />{" "}
            Permanently delete unshared item photos from this draft. Keep the
            invoice and shared product photos.
          </label>
        ) : null}
        <div className="pe-actions">
          <button
            autoFocus
            className="pe-secondary"
            disabled={busy}
            onClick={cleanup ? onDone : onClose}
          >
            {cleanup ? "Done" : "Cancel"}
          </button>
          <button
            className="pe-danger"
            disabled={!eligible || busy || cleanup?.status === "completed"}
            onClick={() => void discard()}
          >
            {busy
              ? "Working…"
              : cleanup
                ? "Check / retry photo cleanup"
                : "Delete draft"}
          </button>
        </div>
      </section>
    </div>
  );
}
