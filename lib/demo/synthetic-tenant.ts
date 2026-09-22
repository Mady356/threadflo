/**
 * Synthetic demo tenant constants and safety guards.
 * Never seed/reset against a real merchant tenant.
 */
export const SYNTHETIC_DEMO_BUSINESS_ID = "demo-palki-2026";
export const SYNTHETIC_DEMO_ENTITY_ID = "ent-demo-palki-2026";
export const SYNTHETIC_DEMO_AS_OF = "2026-09-22";
export const SYNTHETIC_DEMO_STORAGE_KEY = "satvaseekr-synthetic-demo-active";

export function isSyntheticDemoBusinessId(id?: string | null) {
  return id === SYNTHETIC_DEMO_BUSINESS_ID;
}

/** Hard guard: only allow destructive demo ops for the synthetic org. */
export function assertSyntheticDemoTenant(businessId: string, operation: string) {
  if (!isSyntheticDemoBusinessId(businessId)) {
    throw new Error(
      `Refused ${operation}: only the synthetic demo organization (${SYNTHETIC_DEMO_BUSINESS_ID}) may be seeded or reset. Real merchant tenants are protected.`,
    );
  }
}

export function markSyntheticDemoActive() {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(SYNTHETIC_DEMO_STORAGE_KEY, "1");
  } catch {
    // preference only
  }
}

export function clearSyntheticDemoActive() {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(SYNTHETIC_DEMO_STORAGE_KEY);
  } catch {
    // preference only
  }
}

export function isSyntheticDemoActiveFlag() {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(SYNTHETIC_DEMO_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}
