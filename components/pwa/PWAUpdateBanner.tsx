"use client";

type Props = {
  visible: boolean;
  missingChunk: boolean;
  blocked: boolean;
  offline: boolean;
  failure: boolean;
  refreshing: boolean;
  onRefresh: () => void;
  onDismiss: () => void;
};

export function PWAUpdateBanner({ visible, missingChunk, blocked, offline, failure, refreshing, onRefresh, onDismiss }: Props) {
  if (!visible && !offline) return null;
  return (
    <aside aria-label={visible ? "Application update" : "Network status"} className="tf-pwa-panel tf-pwa-update max-w-xl rounded-2xl bg-card p-3 shadow-soft ring-1 ring-border">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div role="status" className="text-sm text-ink">
          <p className="font-semibold">{offline ? "Network unavailable" : missingChunk ? "Part of threadflo could not load" : "New version available"}</p>
          <p className="mt-0.5">
            {offline ? "Reconnect to continue. Check the status of any interrupted transaction."
              : blocked ? "Finish or resolve your current work, then open Settings to refresh."
                : failure ? "Could not check the release. Check your connection and try again."
                  : "Refresh to load the latest version in this tab."}
          </p>
        </div>
        {visible && <div className="flex shrink-0 gap-2">
          <button type="button" onClick={onDismiss} className="tf-button">Later</button>
          {!blocked && !offline && <button type="button" onClick={onRefresh} disabled={refreshing} className="tf-button tf-primary">{refreshing ? "Checking…" : "Refresh"}</button>}
        </div>}
      </div>
    </aside>
  );
}
