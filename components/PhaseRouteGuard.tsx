"use client";

import Link from "next/link";
import { Lock, ArrowLeft, Layers } from "lucide-react";
import { usePhase } from "@/lib/phase-context";
import { MODULE_FIRST_PHASE, MODULE_METADATA, PHASES, type ModuleId } from "@/src/config/phases";
import { ModuleStatusBadge } from "@/components/ModuleStatusBadge";

export function ModuleDisabledScreen({ moduleId }: { moduleId: ModuleId }) {
  const { effectivePhase, isInternalMode } = usePhase();
  const meta = MODULE_METADATA[moduleId];
  const firstPhase = MODULE_FIRST_PHASE[moduleId];
  const nextPhaseName = firstPhase ? PHASES[firstPhase].name : null;

  return (
    <div className="mx-auto max-w-2xl py-12 text-center">
      <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-sageSoft ring-1 ring-border">
        <Lock size={28} className="text-ink/50" />
      </div>
      <div className="mb-3 flex justify-center">
        <ModuleStatusBadge moduleId={moduleId} />
      </div>
      <h2 className="text-2xl font-black text-ink">{meta.name}</h2>
      <p className="mt-3 text-sm leading-relaxed text-ink/65">
        This module is built but not enabled in the current pilot phase ({PHASES[effectivePhase].name}).
        Satvaseekr OS is modular — we expose workflows progressively so pilots stay focused and reliable.
      </p>
      {nextPhaseName && (
        <p className="mt-2 text-sm font-semibold text-muted">
          <Layers size={14} className="mr-1 inline" />
          Planned for: {nextPhaseName}
        </p>
      )}
      {isInternalMode && (
        <p className="mt-4 rounded-md bg-brassSoft px-4 py-2 text-xs text-brass">
          Internal mode: use the phase preview switcher in the sidebar to simulate when this module becomes visible.
        </p>
      )}
      <div className="mt-8 flex justify-center gap-3">
        <Link href="/" className="inline-flex items-center gap-2 rounded-md bg-sage px-4 py-2 text-sm font-semibold text-white">
          <ArrowLeft size={16} /> Back to Home
        </Link>
        <Link href="/settings/phase-readiness" className="inline-flex items-center gap-2 rounded-md bg-white px-4 py-2 text-sm font-semibold text-ink ring-1 ring-border">
          Phase readiness
        </Link>
      </div>
    </div>
  );
}

export function PhaseRouteGuard({ pathname, children }: { pathname: string; children: React.ReactNode }) {
  const { isPathEnabled, getModuleForPath } = usePhase();
  if (isPathEnabled(pathname)) return <>{children}</>;
  return <ModuleDisabledScreen moduleId={getModuleForPath(pathname)} />;
}
