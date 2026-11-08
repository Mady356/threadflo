"use client";

import { useState } from "react";
import { CheckSquare, MoreHorizontal, Square, X } from "lucide-react";

export type BulkAction = {
  label: string;
  onClick: () => void;
  tone?: "primary" | "light" | "healthy" | "urgent";
  disabled?: boolean;
  disabledReason?: string;
};

export function BulkActionBar({ count, actions, moreActions = [], onClear, aboveNavigation = false }: { count: number; actions: BulkAction[]; moreActions?: BulkAction[]; onClear: () => void; aboveNavigation?: boolean }) {
  const [moreOpen, setMoreOpen] = useState(false);
  const allActions = [...actions, ...moreActions];
  if (count <= 0 || allActions.length === 0) return null;
  return (
    <div className={`fixed inset-x-3 z-40 mx-auto rounded-2xl bg-card p-2.5 text-ink shadow-canopy ring-1 ring-border/70 ${aboveNavigation ? "bottom-[calc(var(--tf-nav-height,84px)_+_8px)] max-w-[456px]" : "bottom-4 max-w-4xl md:bottom-6"}`}>
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        <p className="px-2 text-sm font-medium text-ink/70">{count} selected</p>
        <div className="flex flex-wrap gap-2">
          {actions.map((action) => (
            <button
              key={action.label}
              type="button"
              onClick={action.onClick}
              disabled={action.disabled}
              title={action.disabledReason}
              className={`min-h-9 rounded-full px-3.5 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-45 ${
                action.tone === "urgent"
                  ? "bg-urgent text-white"
                  : action.tone === "healthy"
                    ? "bg-sage text-white"
                    : action.tone === "light"
                      ? "bg-white text-ink ring-1 ring-border/70"
                      : "bg-sage text-white"
              }`}
            >
              {action.label}
            </button>
          ))}
          {moreActions.length > 0 && (
            <div className="relative">
              <button type="button" onClick={() => setMoreOpen((current) => !current)} className="inline-flex min-h-9 items-center gap-2 rounded-full bg-white px-3.5 text-sm font-medium text-ink ring-1 ring-border/70">
                <MoreHorizontal size={15} /> More
              </button>
              {moreOpen && (
                <div className="absolute bottom-11 right-0 z-50 min-w-48 rounded-2xl bg-white p-2 shadow-canopy ring-1 ring-border/70">
                  {moreActions.map((action) => (
                    <button
                      key={action.label}
                      type="button"
                      onClick={() => {
                        setMoreOpen(false);
                        action.onClick();
                      }}
                      disabled={action.disabled}
                      title={action.disabledReason}
                      className="flex min-h-9 w-full items-center rounded-xl px-3 text-left text-sm font-medium text-ink hover:bg-sageSoft disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      {action.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
          <button type="button" onClick={onClear} className="inline-flex min-h-9 items-center gap-2 rounded-full bg-white px-3.5 text-sm font-medium text-ink ring-1 ring-border/70">
            <X size={15} /> Clear
          </button>
        </div>
      </div>
      {allActions.some((action) => action.disabled && action.disabledReason) && (
        <p className="mt-2 px-2 text-xs font-medium text-ink/55">
          {allActions.find((action) => action.disabled && action.disabledReason)?.disabledReason}
        </p>
      )}
    </div>
  );
}

export function PassportSelectButton({ selected, onToggle, label = "Select" }: { selected: boolean; onToggle: () => void; label?: string }) {
  return (
    <button
      type="button"
      onClick={onToggle}
      className={`inline-flex min-h-9 items-center justify-center gap-2 rounded-full px-3 text-xs font-medium ring-1 transition ${
        selected ? "bg-sage text-white ring-sage" : "bg-white text-ink ring-border/70"
      }`}
    >
      {selected ? <CheckSquare size={15} /> : <Square size={15} />}
      <span>{selected ? "Selected" : label}</span>
    </button>
  );
}

export function PassportSelectionToolbar({
  active,
  selectedCount,
  totalCount,
  onToggle,
  onClear,
  onSelectAll,
  label = "Select passports",
}: {
  active: boolean;
  selectedCount: number;
  totalCount: number;
  onToggle: () => void;
  onClear: () => void;
  onSelectAll?: () => void;
  label?: string;
}) {
  return (
    <div className="sticky top-3 z-30 flex justify-end">
      <div className="inline-flex items-center gap-2 rounded-full bg-white/95 p-1.5 shadow-canopy ring-1 ring-border/70 backdrop-blur">
        <button
          type="button"
          onClick={onToggle}
          aria-pressed={active}
          aria-label={label}
          title={label}
          className={`inline-flex min-h-9 items-center justify-center gap-2 rounded-full px-3 text-xs font-medium transition ${
            active ? "bg-sage text-white" : "bg-sageSoft text-ink"
          }`}
        >
          {active ? <CheckSquare size={18} /> : <Square size={18} />}
          <span className="hidden sm:inline">{active ? `${selectedCount} selected` : "Select"}</span>
        </button>
        {active && (
          <>
            {onSelectAll && totalCount > 0 && (
              <button type="button" onClick={onSelectAll} className="min-h-9 rounded-full bg-sageSoft px-3 text-xs font-medium text-ink">
                All
              </button>
            )}
            <button type="button" onClick={onClear} aria-label="Clear selection" className="inline-flex min-h-9 items-center justify-center rounded-full bg-sageSoft px-3 text-ink">
              <X size={16} />
            </button>
          </>
        )}
      </div>
    </div>
  );
}
