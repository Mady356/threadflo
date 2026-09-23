"use client";

import { useEffect, useState } from "react";
import {
  activateSyntheticDemo,
  isSyntheticDemoLoaded,
  resetSyntheticDemo,
} from "@/lib/demo/activate-synthetic-demo";
import { SYNTHETIC_DEMO_BUSINESS_ID } from "@/lib/demo/synthetic-tenant";
import {
  isDemoClient,
  loadDemoSeedRemote,
  resetDemoSeedRemote,
  validateDemoSeedRemote,
} from "@/lib/operational/hydrate";
import { useOSStore } from "@/lib/os-store";

/**
 * Load / reset the isolated synthetic demo organization.
 * - Local/dev: writes TemporaryLocalData (existing path).
 * - Demo deployment: seeds/resets Postgres snapshot via /api/demo/seed.
 */
export function SyntheticDemoControls() {
  const store = useOSStore();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [seedInfo, setSeedInfo] = useState<string | null>(null);
  const demoDeploy = isDemoClient();
  const active = store.isSyntheticDemo || isSyntheticDemoLoaded() || store.businessGroup.id === SYNTHETIC_DEMO_BUSINESS_ID || demoDeploy;

  useEffect(() => {
    if (!demoDeploy) return;
    void validateDemoSeedRemote().then((result) => {
      if (result.ok && "status" in result) {
        const status = result.status as { seedVersion?: string; matchesFixture?: boolean; installed?: boolean };
        setSeedInfo(
          status?.installed
            ? `Seed ${status.seedVersion || "unknown"}${status.matchesFixture ? " (matches fixture)" : " (drifted)"}`
            : "Demo seed not installed in database yet",
        );
      }
    });
  }, [demoDeploy]);

  const onLoad = async () => {
    setError(null);
    setBusy(true);
    try {
      if (demoDeploy) {
        const ok = window.confirm(
          `Load demo seed into the demo database?\n\nThis installs the versioned synthetic dataset for ${SYNTHETIC_DEMO_BUSINESS_ID}. Repeated loads with the same checksum are no-ops.`,
        );
        if (!ok) {
          setBusy(false);
          return;
        }
        const result = await loadDemoSeedRemote({ force: false });
        if (!result.ok) throw new Error(result.error);
        window.location.reload();
        return;
      }

      if (store.businessGroup.id && store.businessGroup.id !== SYNTHETIC_DEMO_BUSINESS_ID && !store.businessGroup.is_demo) {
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

  const onReset = async () => {
    setError(null);
    if (!active && !demoDeploy) {
      setError("Reset is only available while the synthetic demo organization is loaded.");
      return;
    }
    const ok = window.confirm(
      `Reset synthetic demo data for ${SYNTHETIC_DEMO_BUSINESS_ID}?\n\nTransactions made after loading the demo will be discarded. Real merchant tenants are never touched.`,
    );
    if (!ok) return;
    setBusy(true);
    try {
      if (demoDeploy) {
        const result = await resetDemoSeedRemote();
        if (!result.ok) throw new Error(result.error);
        window.location.reload();
        return;
      }
      resetSyntheticDemo({ reload: true });
      activateSyntheticDemo({ reload: true });
    } catch (err) {
      setBusy(false);
      setError(err instanceof Error ? err.message : "Failed to reset synthetic demo");
    }
  };

  const onValidate = async () => {
    setError(null);
    setBusy(true);
    try {
      if (demoDeploy) {
        const result = await validateDemoSeedRemote();
        if (!result.ok) throw new Error(result.error);
        setSeedInfo(JSON.stringify(result.validation || result.status || result, null, 2));
      } else {
        setSeedInfo(active ? "Local synthetic demo is loaded in browser storage." : "Local synthetic demo is not loaded.");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Validate failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-2xl bg-card p-4 ring-1 ring-border/70">
      <h3 className="text-lg font-black">Synthetic demo organization</h3>
      <p className="mt-1 text-sm text-ink/60">
        Isolated sample business ({SYNTHETIC_DEMO_BUSINESS_ID}). {demoDeploy ? "Demo deployment uses the Postgres snapshot seeder." : "Local mode uses browser storage only."}
      </p>
      {seedInfo ? <pre className="mt-2 max-h-40 overflow-auto rounded bg-black/5 p-2 text-xs">{seedInfo}</pre> : null}
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className="btn" disabled={busy} onClick={() => void onLoad()}>
          {active ? "Reload demo data" : "Load synthetic demo data"}
        </button>
        <button type="button" className="btn" disabled={busy || (!active && !demoDeploy)} onClick={() => void onReset()}>
          Reset demo
        </button>
        <button type="button" className="btn" disabled={busy} onClick={() => void onValidate()}>
          Validate dataset
        </button>
      </div>
      {error ? <p className="mt-2 text-sm text-red-700">{error}</p> : null}
    </div>
  );
}
