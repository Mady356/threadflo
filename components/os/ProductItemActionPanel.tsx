"use client";

import Link from "next/link";
import { ArrowRight, X } from "lucide-react";
import { formatHumanLabel } from "@/lib/os-format";
import type { MasterSearchResult } from "@/lib/master-search";

export function ProductItemActionPanel({ result, onClose }: { result: MasterSearchResult; onClose: () => void }) {
  const suggested = result.allowedActions.find((action) => action.href === result.suggestedAction.href && action.label === result.suggestedAction.label) || result.allowedActions[0];
  return (
    <aside className="rounded-xl bg-sageSoft p-4 ring-1 ring-border/70" aria-label="Record actions">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.1em] text-sageDark">{formatHumanLabel(result.type)}</p>
          <h3 className="mt-1 text-lg font-semibold text-ink">{result.title}</h3>
          <p className="mt-1 text-sm text-muted">{result.subtitle}</p>
        </div>
        <button type="button" onClick={onClose} aria-label="Close record actions" className="grid h-8 w-8 place-items-center rounded-lg bg-card text-muted ring-1 ring-border/70"><X size={15} /></button>
      </div>
      {result.currentState && <div className="mt-3 rounded-lg bg-card px-3 py-2 ring-1 ring-border/60"><p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted">Current state</p><p className="mt-1 text-sm font-medium text-ink">{result.currentState}</p></div>}
      {suggested && <div className="mt-3"><p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted">Suggested next action</p><Link href={suggested.href} className="mt-1 inline-flex min-h-10 items-center gap-2 rounded-lg bg-sage px-3 text-sm font-semibold text-white">{suggested.label}<ArrowRight size={14} /></Link></div>}
      {result.allowedActions.length > 1 && <div className="mt-3"><p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted">Other valid actions</p><div className="mt-1 flex flex-wrap gap-2">{result.allowedActions.filter((entry) => entry !== suggested).map((entry) => <Link key={`${entry.href}-${entry.label}`} href={entry.href} className="inline-flex min-h-9 items-center rounded-lg bg-card px-3 text-sm font-semibold text-ink ring-1 ring-border/70">{entry.label}</Link>)}</div></div>}
      {!result.allowedActions.length && <p className="mt-3 rounded-lg bg-card px-3 py-2 text-sm text-muted ring-1 ring-border/60">No valid actions are available for your current access and this record state.</p>}
    </aside>
  );
}

