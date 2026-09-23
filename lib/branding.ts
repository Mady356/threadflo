/**
 * Centralized product branding for threadflo.
 *
 * Public name is always lowercase "threadflo".
 * Assistant display name is "Ask threadflo".
 *
 * Technical identifiers (env vars, localStorage keys, migration history,
 * demo seed paths, cookie names) intentionally keep satvaseekr* for
 * backward compatibility — see docs/THREADFLO_REBRAND_REPORT.md.
 */

export const BRAND = {
  /** Canonical public product name (lowercase, including sentence starts). */
  name: "threadflo",
  /** Short wordmark for tight UI chrome. */
  wordmark: "threadflo",
  /** Assistant product surface. */
  assistantName: "Ask threadflo",
  /** Browser / PWA application label. */
  appName: "threadflo",
  /** Longer product description for metadata. */
  tagline: "Product passport operating system for textile businesses",
  /** Default document title. */
  documentTitle: "threadflo",
  /** Legacy internal code name (do not show in UI). */
  legacyCodeName: "satvaseekr",
} as const;

export type BrandConfig = typeof BRAND;

/** User-visible product name. Prefer this over hard-coded strings. */
export function brandName(): string {
  return BRAND.name;
}

/** User-visible assistant name. */
export function assistantBrandName(): string {
  return BRAND.assistantName;
}

/**
 * Map persisted assistant role ids to display labels.
 * Historical messages may store role "satvaseekr" — keep reading them.
 */
export function assistantRoleLabel(role: string | null | undefined): string {
  if (!role) return BRAND.assistantName;
  const normalized = String(role).toLowerCase();
  if (normalized === "satvaseekr" || normalized === "threadflo" || normalized === "assistant") {
    return BRAND.assistantName;
  }
  if (normalized === "owner" || normalized === "user") return "You";
  if (normalized === "system") return "System";
  return role;
}

/** Opening / loading copy. */
export function openingBrandMessage(): string {
  return `Opening ${BRAND.name}...`;
}

/** Auth / marketing “new to …” line. */
export function newToBrandQuestion(): string {
  return `New to ${BRAND.name}?`;
}

/** Install / PWA prompt title. */
export function installBrandTitle(): string {
  return `Install ${BRAND.name}`;
}

/**
 * Read a localStorage key with optional legacy fallbacks.
 * Never deletes legacy keys.
 */
export function readStorageWithLegacy(primaryKey: string, legacyKeys: string[]): string | null {
  if (typeof window === "undefined") return null;
  try {
    const primary = window.localStorage.getItem(primaryKey);
    if (primary != null) return primary;
    for (const key of legacyKeys) {
      const value = window.localStorage.getItem(key);
      if (value != null) {
        // Idempotent migrate: copy forward, keep legacy.
        window.localStorage.setItem(primaryKey, value);
        return value;
      }
    }
  } catch {
    return null;
  }
  return null;
}
