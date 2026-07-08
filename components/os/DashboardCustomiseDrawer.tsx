"use client";

import { useState } from "react";
import { Check, GripVertical, Pin, PinOff, X } from "lucide-react";
import { MAX_PINNED_FORMS, OS_MODULES, RECOMMENDED_PINNED_FORMS, type OSFormDefinition } from "@/lib/os-platform";

/**
 * Slim side panel for personalising the OS dashboard: pin/unpin forms grouped
 * by module and drag-reorder pinned forms. Convenience only — it can never
 * surface a form the worker's function access does not allow.
 */
export function DashboardCustomiseDrawer({
  open,
  onClose,
  availableForms,
  pinnedKeys,
  onChange,
}: {
  open: boolean;
  onClose: () => void;
  availableForms: OSFormDefinition[];
  pinnedKeys: string[];
  onChange: (next: string[]) => void;
}) {
  const [dragKey, setDragKey] = useState<string | null>(null);

  if (!open) return null;

  const pinnedForms = pinnedKeys
    .map((key) => availableForms.find((form) => form.key === key))
    .filter((form): form is OSFormDefinition => Boolean(form));

  const togglePin = (formKey: string) => {
    if (pinnedKeys.includes(formKey)) {
      onChange(pinnedKeys.filter((key) => key !== formKey));
      return;
    }
    if (pinnedKeys.length >= MAX_PINNED_FORMS) return;
    onChange([...pinnedKeys, formKey]);
  };

  const moveTo = (sourceKey: string, targetKey: string) => {
    if (sourceKey === targetKey) return;
    const next = pinnedKeys.filter((key) => key !== sourceKey);
    const targetIndex = next.indexOf(targetKey);
    if (targetIndex < 0) return;
    next.splice(targetIndex, 0, sourceKey);
    onChange(next);
  };

  return (
    <>
      <button type="button" aria-label="Close customise panel" onClick={onClose} className="fixed inset-0 z-40 bg-ink/20 backdrop-blur-[1px]" />
      <aside className="fixed inset-y-0 right-0 z-50 flex w-full max-w-sm flex-col bg-paper shadow-md ring-1 ring-border" aria-label="Customise dashboard">
        <div className="flex items-center justify-between border-b border-border/70 px-4 py-3">
          <div>
            <h2 className="text-sm font-semibold text-ink">Customise dashboard</h2>
            <p className="text-[11px] font-medium text-muted">Pin the forms you use most. Recommended: up to {RECOMMENDED_PINNED_FORMS}.</p>
          </div>
          <button type="button" onClick={onClose} className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-sage px-3 text-xs font-semibold text-white hover:bg-sageDark">
            <Check size={13} /> Done
          </button>
        </div>

        <div className="safe-scroll flex-1 overflow-y-auto px-4 py-4">
          {pinnedForms.length > 0 && (
            <section>
              <h3 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted">Pinned · drag to reorder</h3>
              <ul className="mt-2 space-y-1.5">
                {pinnedForms.map((form) => (
                  <li
                    key={form.key}
                    draggable
                    onDragStart={() => setDragKey(form.key)}
                    onDragEnd={() => setDragKey(null)}
                    onDragOver={(event) => event.preventDefault()}
                    onDrop={() => { if (dragKey) moveTo(dragKey, form.key); setDragKey(null); }}
                    className={`flex items-center gap-2 rounded-lg bg-card px-2.5 py-2 ring-1 transition-all ${dragKey === form.key ? "opacity-50 ring-sage" : "ring-border/70"}`}
                  >
                    <GripVertical size={14} className="shrink-0 cursor-grab text-muted/70" />
                    <span className="min-w-0 flex-1 truncate text-sm font-medium text-ink">{form.label}</span>
                    <button type="button" onClick={() => togglePin(form.key)} aria-label={`Unpin ${form.label}`} className="grid h-7 w-7 shrink-0 place-items-center rounded-md text-muted hover:bg-surface hover:text-urgent">
                      <X size={13} />
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {OS_MODULES.map((module) => {
            const forms = availableForms.filter((form) => form.module === module.key && form.status === "available");
            if (!forms.length) return null;
            return (
              <section key={module.key} className="mt-5">
                <h3 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted">{module.label}</h3>
                <ul className="mt-2 space-y-1">
                  {forms.map((form) => {
                    const pinned = pinnedKeys.includes(form.key);
                    const capped = !pinned && pinnedKeys.length >= MAX_PINNED_FORMS;
                    return (
                      <li key={form.key}>
                        <button
                          type="button"
                          onClick={() => togglePin(form.key)}
                          disabled={capped}
                          title={capped ? `Maximum ${MAX_PINNED_FORMS} pinned forms` : undefined}
                          className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-sm font-medium transition-colors ${pinned ? "bg-sageSoft text-sageDark" : "text-ink hover:bg-surface"} disabled:cursor-not-allowed disabled:opacity-45`}
                        >
                          <span className="truncate">{form.label}</span>
                          {pinned ? <PinOff size={13} className="shrink-0" /> : <Pin size={13} className="shrink-0 text-muted" />}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })}
        </div>
      </aside>
    </>
  );
}
