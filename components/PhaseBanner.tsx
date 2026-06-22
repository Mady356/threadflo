"use client";

import { usePhase } from "@/lib/phase-context";
import { PHASES, type PhaseId } from "@/src/config/phases";

export function PhaseBanner() {
  const { config, envPhase, previewPhase, isInternalMode } = usePhase();
  const banner = config.warningBanner;
  if (!banner) return null;

  const tone =
    envPhase === "internal"
      ? "border-brassSoft bg-brassSoft text-brass"
      : "border-sage/25 bg-sageSoft text-sageDark";

  return (
    <div className={`mb-4 inline-flex max-w-full rounded-full border px-3 py-1.5 text-xs font-semibold ${tone}`}>
      <p className="truncate">{banner}</p>
      {isInternalMode && previewPhase && (
        <p className="mt-1 text-xs font-normal opacity-80">
          Previewing {PHASES[previewPhase].name} — env is still internal ({envPhase})
        </p>
      )}
      {envPhase === "internal" && !previewPhase && (
        <p className="mt-1 text-xs font-normal opacity-80">Internal Testing — Not Pilot Ready</p>
      )}
    </div>
  );
}

export function PhasePreviewSwitcher() {
  const { canPreviewPhases, previewPhase, setPreviewPhase, effectivePhase } = usePhase();
  if (!canPreviewPhases) return null;

  const options: { id: PhaseId | "all"; label: string }[] = [
    { id: "all", label: "All modules (internal)" },
    { id: "phase1", label: "Preview Phase 1" },
    { id: "phase2", label: "Preview Phase 2" },
    { id: "phase3", label: "Preview Phase 3" },
    { id: "phase4", label: "Preview Phase 4" },
    { id: "phase5", label: "Preview Phase 5" },
  ];

  return (
    <div className="hidden rounded-2xl bg-sageSoft/70 p-3 md:block">
      <p className="text-xs font-bold uppercase text-ink/40">Internal preview</p>
      <select
        className="mt-2 w-full rounded-xl border border-ink/10 bg-white px-2 py-1.5 text-xs font-semibold text-ink"
        value={previewPhase ?? "all"}
        onChange={(e) => setPreviewPhase(e.target.value === "all" ? null : (e.target.value as PhaseId))}
      >
        {options.map((o) => (
          <option key={o.id} value={o.id}>{o.label}</option>
        ))}
      </select>
      <p className="mt-1 text-[10px] text-ink/45">Showing: {PHASES[effectivePhase].name}</p>
    </div>
  );
}
