import { headers } from "next/headers";
import { AuthError, getCurrentUser } from "@/lib/server/auth";
import { isOperator } from "@/lib/observability/operators";

import { hostedHqConfig, isHostedHqDeployment, isHqPilotIdentity } from "./hosted-hq-config";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { isTemporaryAuthError } from "@/lib/auth/session-policy";

export async function requireEngineeringFounder(verifiedUser?: { id: string }) {
  if (isHostedHqDeployment()) {
    const config = hostedHqConfig();
    const founder = config && await getHostedFounder();
    // The e-mail address only tells HQ which founder label (Today's to-do lists) is this founder. It is never stored.
    return founder && { id: founder.id, origin: config.origin, email: founder.email as string | null };
  }
  const origin = process.env.THREADFLO_ENGINEERING_ORIGIN;
  if (process.env.SATVASEEKR_APP_ENV !== "development" || process.env.VERCEL || process.env.VERCEL_ENV || !origin || !/^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(origin)
    || !process.env.THREADFLO_ENGINEERING_STATE_DIR) return null;
  const host = (await headers()).get("host");
  if (host !== new URL(origin).host) return null;
  const user = verifiedUser ?? await getCurrentUser();
  return user && isOperator(user.id) && isOperator(user.id, process.env.THREADFLO_ENGINEERING_FOUNDER_IDS ?? "")
    ? { id: user.id.toLowerCase(), origin, email: (user as { email?: string | null }).email ?? null }
    : null;
}

export async function getHostedFounder() {
  const config = hostedHqConfig();
  if (!config || (await headers()).get("host") !== new URL(config.origin).host) return null;
  const supabase = await createSupabaseServerClient();
  const authorization = (await headers()).get("authorization");
  const bearer = authorization?.startsWith("Bearer ") ? authorization.slice(7).trim() : undefined;
  const { data: verified, error: claimsError } = await supabase.auth.getClaims(bearer);
  if (isTemporaryAuthError(claimsError)) throw new AuthError("Authentication temporarily unavailable", 503);
  // An OAuth token grants the connector a narrow audience. It never opens founder screens or actions.
  if (claimsError || !verified?.claims || "client_id" in verified.claims) return null;
  // Founders need a two-factor session unless the owner has accepted password-only access
  // for this protected deployment. The disposable pilot uses synthetic accounts.
  if (!config.pilot && verified.claims.aal !== "aal2" && process.env.THREADFLO_HQ_ALLOW_SINGLE_FACTOR !== "1") return null;
  const { data: { user }, error } = await supabase.auth.getUser(bearer);
  if (isTemporaryAuthError(error)) throw new AuthError("Authentication temporarily unavailable", 503);
  if (error || user?.id !== verified.claims.sub || !user?.email || !user.email_confirmed_at || user.is_anonymous ||
      (config.pilot && (!isHqPilotIdentity(user.email) || user.app_metadata?.threadflo_hq_fixture !== true)) ||
      !isOperator(user.id) || !isOperator(user.id, process.env.THREADFLO_ENGINEERING_FOUNDER_IDS ?? "")) return null;
  return {
    id: user.id.toLowerCase(), email: user.email, phone: null, name: null,
    businessId: null, businessName: null, role: null, source: "supabase" as const, controlRoomFounder: true as const,
  };
}
