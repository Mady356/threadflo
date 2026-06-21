"use client";

import { CheckSquare, Square, X } from "lucide-react";

export type BulkAction = {
  label: string;
  onClick: () => void;
  tone?: "primary" | "light" | "healthy" | "urgent";
  disabled?: boolean;
};

export function BulkActionBar({ count, actions, onClear }: { count: number; actions: BulkAction[]; onClear: () => void }) {
  if (count <= 0 || actions.length === 0) return null;
  return (
    <div className="fixed inset-x-3 bottom-4 z-40 mx-auto max-w-4xl rounded-[24px] bg-ink p-3 text-white shadow-satva md:bottom-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="px-2 text-sm font-black">{count} selected</p>
        <div className="flex flex-wrap gap-2">
          {actions.map((action) => (
            <button
              key={action.label}
              type="button"
              onClick={action.onClick}
              disabled={action.disabled}
              className={`min-h-11 rounded-full px-4 text-sm font-black transition disabled:cursor-not-allowed disabled:opacity-45 ${
                action.tone === "urgent"
                  ? "bg-urgent text-white"
                  : action.tone === "healthy"
                    ? "bg-healthy text-white"
                    : action.tone === "light"
                      ? "bg-white/10 text-white ring-1 ring-white/20"
                      : "bg-white text-ink"
              }`}
            >
              {action.label}
            </button>
          ))}
          <button type="button" onClick={onClear} className="inline-flex min-h-11 items-center gap-2 rounded-full bg-white/10 px-4 text-sm font-black text-white ring-1 ring-white/20">
            <X size={15} /> Clear
          </button>
        </div>
      </div>
    </div>
  );
}

export function PassportSelectButton({ selected, onToggle, label = "Select" }: { selected: boolean; onToggle: () => void; label?: string }) {
  return (
    <button
      type="button"
      onClick={onToggle}
      className={`inline-flex min-h-10 items-center justify-center gap-2 rounded-full px-4 text-xs font-black ring-1 transition ${
        selected ? "bg-ink text-white ring-ink" : "bg-white text-ink ring-ink/10"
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
      <div className="inline-flex items-center gap-2 rounded-full bg-white/95 p-2 shadow-satva ring-1 ring-ink/10 backdrop-blur">
        <button
          type="button"
          onClick={onToggle}
          aria-pressed={active}
          aria-label={label}
          title={label}
          className={`inline-flex min-h-10 items-center justify-center gap-2 rounded-full px-3 text-xs font-black transition ${
            active ? "bg-ink text-white" : "bg-mist text-ink"
          }`}
        >
          {active ? <CheckSquare size={18} /> : <Square size={18} />}
          <span className="hidden sm:inline">{active ? `${selectedCount} selected` : "Select"}</span>
        </button>
        {active && (
          <>
            {onSelectAll && totalCount > 0 && (
              <button type="button" onClick={onSelectAll} className="min-h-10 rounded-full bg-mist px-3 text-xs font-black text-ink">
                All
              </button>
            )}
            <button type="button" onClick={onClear} aria-label="Clear selection" className="inline-flex min-h-10 items-center justify-center rounded-full bg-mist px-3 text-ink">
              <X size={16} />
            </button>
          </>
        )}
      </div>
    </div>
  );
}
