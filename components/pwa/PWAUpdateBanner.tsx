"use client";

import Link from "next/link";

export const OFFLINE_NOTES_ROUTE = "/more/settings/offline-notes";

type Props = {
  visible: boolean;
  missingChunk: boolean;
  blocked: boolean;
  offline: boolean;
  failure: boolean;
  refreshing: boolean;
  onRefresh: () => void;
  onDismiss: () => void;
  /** Offline notes on this device for the signed-in business that are still to be entered. */
  pendingNotes?: number;
  onNotesLater?: () => void;
};

// Priority: network status, then application update, then offline notes to enter.
export function PWAUpdateBanner({ visible, missingChunk, blocked, offline, failure, refreshing, onRefresh, onDismiss, pendingNotes = 0, onNotesLater }: Props) {
  const notes = !offline && !visible && pendingNotes > 0;
  if (!visible && !offline && !notes) return null;
  return (
    <aside aria-label={offline ? "Network status" : visible ? "Application update" : "Offline notes"} className="tf-pwa-panel tf-pwa-update max-w-xl rounded-2xl bg-card p-3 shadow-soft ring-1 ring-border">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div role="status" className="text-sm text-ink">
          <p className="font-semibold">
            {offline ? "Network unavailable"
              : visible ? (missingChunk ? "Part of threadflo could not load" : "New version available")
                : `${pendingNotes} offline ${pendingNotes === 1 ? "note" : "notes"} to enter`}
          </p>
          <p className="mt-0.5">
            {offline ? "Nothing is posted until you reconnect. Work saved on this device is kept. To write down sales meanwhile, use Offline notes. When you are back, check the status of any interrupted transaction."
              : visible ? (blocked ? "Finish or resolve your current work, then open Settings to refresh."
                : failure ? "Could not check the release. Check your connection and try again."
                  : "Refresh to load the latest version in this tab.")
                : "You wrote these while offline. Enter each one in Sales or Purchase, then mark it as entered."}
          </p>
        </div>
        {offline && (visible || !blocked) && <div className="flex shrink-0 gap-2">
          {visible && <button type="button" onClick={onDismiss} className="tf-button">Later</button>}
          {!blocked && <a href="/offline.html" className="tf-button">Offline notes</a>}
        </div>}
        {!offline && visible && <div className="flex shrink-0 gap-2">
          <button type="button" onClick={onDismiss} className="tf-button">Later</button>
          {!blocked && <button type="button" onClick={onRefresh} disabled={refreshing} className="tf-button tf-primary">{refreshing ? "Checking…" : "Refresh"}</button>}
        </div>}
        {notes && <div className="flex shrink-0 gap-2">
          <button type="button" onClick={onNotesLater} className="tf-button">Later</button>
          <Link href={OFFLINE_NOTES_ROUTE} className="tf-button tf-primary">Review</Link>
        </div>}
      </div>
    </aside>
  );
}
