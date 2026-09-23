"use client";

import { useOSStore } from "@/lib/os-store";
import { isDemoClient } from "@/lib/operational/hydrate";
import { getAppEnvironmentLabel } from "@/lib/client-environment";

/** Subtle persistent indicator for demo / non-production deployments. */
export function EnvironmentBanner() {
  const store = useOSStore();
  const demoClient = isDemoClient();
  const synthetic = Boolean(store.isSyntheticDemo || store.businessGroup?.is_demo);
  if (!demoClient && !synthetic) return null;

  const label = demoClient ? getAppEnvironmentLabel() : "Demo Data";
  return (
    <div
      role="status"
      className="w-full border-b border-amber-200/80 bg-amber-50/90 px-3 py-1.5 text-center text-xs font-medium text-amber-900"
    >
      {label} — synthetic sample business. Not a real merchant account. Accounting sync is blocked.
    </div>
  );
}
