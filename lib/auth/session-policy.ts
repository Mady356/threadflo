import type { AuthSessionUser } from "@/lib/auth-types";

export const SIGN_OUT_SIGNAL = "threadflo:sign-out";

export function needsOrganizationRecovery(user: AuthSessionUser | null, flagged?: boolean): boolean {
  return Boolean(flagged || (user?.source === "supabase" && !user.businessId && user.localFounder !== true && user.controlRoomFounder !== true));
}

/** Transport/rate-limit failures must not be interpreted as revoked credentials. */
export function isTemporaryAuthError(error: { name?: string; status?: number } | null | undefined): boolean {
  return Boolean(error && (error.name === "AuthRetryableFetchError" || !error.status || error.status >= 500 || error.status === 429));
}

export function sessionResponseKind(status: number): "valid" | "expired" | "blocked" | "unavailable" {
  if (status === 401) return "expired";
  if (status === 403) return "blocked";
  return status >= 200 && status < 300 ? "valid" : "unavailable";
}
