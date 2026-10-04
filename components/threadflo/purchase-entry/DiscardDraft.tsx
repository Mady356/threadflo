"use client";
import { useRef, useState } from "react";
import { Trash2 } from "lucide-react";
import { captureJSON } from "@/lib/smart-capture/client";
import { useConfirmationFocus } from "./useConfirmationFocus";
export function DiscardDraft({
  draftKey,
  id,
  label,
  onClose,
  onDone,
  onPendingChange,
}: {
  draftKey: string;
  id: string;
  label: string;
  onClose: () => void;
  onDone: () => void;
  onPendingChange?: (pending:boolean)=>void;
}) {
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [deletePhotos, setDeletePhotos] = useState(false),
    [cleanup, setCleanup] = useState<{
      status: string;
      photos?: number;
      error?: string;
    } | null>(null);
  useConfirmationFocus("discard-title", cleanup ? onDone : onClose, busy);
  const submitting=useRef(false);
  async function discard() {
    if(submitting.current)return;
    submitting.current=true;
    setBusy(true);
    setError('');
    onPendingChange?.(true);
    try {
      const result = await captureJSON("/api/purchase-invoices/discard", {
        key: draftKey,
        id,
        deletePhotos,
      },30000);
      if(result.discarded!==true)throw Error('Deletion was not confirmed. Your draft is retained.');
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
      submitting.current=false;
      onPendingChange?.(false);
    }
  }
  if(busy&&onPendingChange)return null;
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
        ) : (
          <p>
            This removes an unposted draft from active purchases. If it has
            already been received or posted, deletion will be blocked. Existing products and shared
            photos will not be deleted.
          </p>
        )}
        {error ? <p role="alert">{error}</p> : null}
        {!cleanup ? (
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
            disabled={busy || cleanup?.status === "completed"}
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
