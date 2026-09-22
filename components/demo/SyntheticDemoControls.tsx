"use client";

import { useState } from "react";
import {
  activateSyntheticDemo,
  isSyntheticDemoLoaded,
  resetSyntheticDemo,
} from "@/lib/demo/activate-synthetic-demo";
import { SYNTHETIC_DEMO_BUSINESS_ID } from "@/lib/demo/synthetic-tenant";
import { useOSStore } from "@/lib/os-store";

/**
 * Load / reset the isolated synthetic demo organization.
 * Hard-guarded: never runs against a real merchant tenant.
 */
export function SyntheticDemoControls() {
  const store = useOSStore();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const active = store.isSyntheticDemo || isSyntheticDemoLoaded() || store.businessGroup.id === SYNTHETIC_DEMO_BUSINESS_ID;

  const onLoad = () => {
    setError(null);
    setBusy(true);
    try {
      if (store.businessGroup.id && store.businessGroup.id !== SYNTHETIC_DEMO_BUSINESS_ID && !store.businessGroup.is_demo) {
        // Switching away from a real merchant: require explicit confirm.
        const ok = window.confirm(
          `Load synthetic demo org (${SYNTHETIC_DEMO_BUSINESS_ID})?\n\nThis replaces local workspace data with the demo fixture. It will not write to a real merchant database. Continue?`,
        );
        if (!ok) {
          setBusy(false);
          return;
        }
      }
      activateSyntheticDemo({ reload: true });
    } catch (err) {
      setBusy(false);
      setError(err instanceof Error ? err.message : "Failed to load synthetic demo");
    }
  };

  const onReset = () => {
    setError(null);
    if (!active) {
      setError("Reset is only available while the synthetic demo organization is loaded.");
      return;
    }
    const ok = window.confirm(
      `Reset synthetic demo data for ${SYNTHETIC_DEMO_BUSINESS_ID} only?\n\nThis deletes demo-owned local records and restores the default seed. Real merchant tenants are never touched.`,
    );
    if (!ok) return;
    setBusy(true);
    try {
      resetSyntheticDemo({ reload: true });
    } catch (err) {
      setBusy(false);
      setError(err instanceof Error ? err.message : "Failed to reset synthetic demo");
    }
  };

  return (
    <div className="mt-6 rounded-2xl border border-dashed border-amber-700/40 bg-amber-50/60 p-4">
      <p className="text-xs font-black uppercase tracking-wide text-amber-900/70">Synthetic demo organization</p>
      <h4 className="mt-1 text-lg font-black text-ink">Realistic test tenant</h4>
      <p className="mt-2 text-sm text-ink/60">
        Loads a separate <span className="font-mono text-xs">{SYNTHETIC_DEMO_BUSINESS_ID}</span> business
        ({active ? "currently active" : "not loaded"}) with purchases, stock, jobs, sales and Owner metrics.
        Accounting / payment sync stays blocked. Reset only deletes this demo org&apos;s local records.
      </p>
      <div className="mt-4 flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={onLoad}
          className="min-h-10 rounded-full bg-ink px-4 text-sm font-black text-white disabled:opacity-50"
        >
          {active ? "Reload demo data" : "Load synthetic demo data"}
        </button>
        <button
          type="button"
          disabled={busy || !active}
          onClick={onReset}
          className="min-h-10 rounded-full bg-white px-4 text-sm font-black text-ink ring-1 ring-border disabled:opacity-40"
        >
          Reset demo data
        </button>
      </div>
      {error ? <p className="mt-3 text-sm font-semibold text-red-700">{error}</p> : null}
    </div>
  );
}
