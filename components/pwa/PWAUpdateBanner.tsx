"use client";

export function PWAUpdateBanner({ visible, onRefresh, onDismiss }: { visible: boolean; onRefresh: () => void; onDismiss: () => void }) {
  if (!visible) return null;
  return (
    <div className="fixed inset-x-4 bottom-4 z-50 mx-auto max-w-xl rounded-2xl bg-card p-3 shadow-soft ring-1 ring-border md:bottom-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm font-medium text-ink">New version available. Refresh to update.</p>
        <div className="flex gap-2">
          <button type="button" onClick={onDismiss} className="min-h-9 rounded-xl bg-card px-3 text-sm font-medium text-ink ring-1 ring-border/70">Dismiss</button>
          <button type="button" onClick={onRefresh} className="min-h-9 rounded-xl bg-sage px-3 text-sm font-semibold text-white">Refresh</button>
        </div>
      </div>
    </div>
  );
}
