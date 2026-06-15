"use client";

import { usePhase } from "@/lib/phase-context";
import { MODULE_FIRST_PHASE, PHASES, type ModuleId } from "@/src/config/phases";

const LABELS = {
  ready_for_pilot: { text: "Ready for pilot", className: "bg-emerald-50 text-emerald-800 ring-emerald-200" },
  internal_only: { text: "Internal only", className: "bg-amber-50 text-amber-800 ring-amber-200" },
  coming_next_phase: { text: "Coming in next phase", className: "bg-sky-50 text-sky-800 ring-sky-200" },
  needs_setup: { text: "Needs setup", className: "bg-violet-50 text-violet-800 ring-violet-200" },
  disabled_in_phase: { text: "Disabled in this phase", className: "bg-stone-100 text-stone-600 ring-stone-200" },
} as const;

export function ModuleStatusBadge({ moduleId }: { moduleId: ModuleId }) {
  const { getModuleStatus, isInternalMode } = usePhase();
  const status = getModuleStatus(moduleId);
  const label = LABELS[status];
  const nextPhase = MODULE_FIRST_PHASE[moduleId];

  if (!isInternalMode && status !== "ready_for_pilot") {
    if (status === "disabled_in_phase" || status === "coming_next_phase") {
      return (
        <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-bold ring-1 ${label.className}`}>
          {nextPhase ? `Coming in ${PHASES[nextPhase].name}` : label.text}
        </span>
      );
    }
  }

  return (
    <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-bold ring-1 ${label.className}`}>
      {label.text}
    </span>
  );
}

export function ModuleMaturityPanel({ moduleId }: { moduleId: ModuleId }) {
  const { getModuleMetadata, isInternalMode, isFeatureEnabled } = usePhase();
  if (!isInternalMode || !isFeatureEnabled("module_maturity_metadata")) return null;

  const meta = getModuleMetadata(moduleId);
  return (
    <div className="mt-4 rounded-lg border border-dashed border-amber-200 bg-amber-50/50 p-4 text-xs">
      <p className="font-bold uppercase text-amber-800">Module maturity (internal)</p>
      <dl className="mt-2 grid gap-1 text-ink/70">
        <div><dt className="inline font-semibold">Maturity: </dt><dd className="inline">{meta.maturity}</dd></div>
        <div><dt className="inline font-semibold">Owner: </dt><dd className="inline">{meta.owner}</dd></div>
        <div><dt className="inline font-semibold">Updated: </dt><dd className="inline">{meta.last_updated}</dd></div>
        {meta.known_risks.length > 0 && (
          <div><dt className="font-semibold">Risks: </dt><dd>{meta.known_risks.join("; ")}</dd></div>
        )}
        {meta.next_steps.length > 0 && (
          <div><dt className="font-semibold">Next: </dt><dd>{meta.next_steps.join("; ")}</dd></div>
        )}
      </dl>
    </div>
  );
}
