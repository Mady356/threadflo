import { headers } from "next/headers";
import { getCurrentUser } from "@/lib/server/auth";
import { isOperator } from "@/lib/observability/operators";
import { hostedDatabaseSettings } from "@/lib/living-map/hosted-settings";
import { createSupabaseServerClient } from "@/lib/supabase/server";

// Engineering execution (goals, plans, the Codex worker) stays local-only.
export async function requireEngineeringFounder(verifiedUser?: { id: string }) {
  const origin = process.env.THREADFLO_ENGINEERING_ORIGIN;
  if (process.env.SATVASEEKR_APP_ENV !== "development" || process.env.VERCEL || process.env.VERCEL_ENV || !origin || !/^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(origin)
    || !process.env.THREADFLO_ENGINEERING_STATE_DIR) return null;
  const host = (await headers()).get("host");
  if (host !== new URL(origin).host) return null;
  const user = verifiedUser ?? await getCurrentUser();
  return user && isOperator(user.id) && isOperator(user.id, process.env.THREADFLO_ENGINEERING_FOUNDER_IDS ?? "")
    ? { id: user.id.toLowerCase(), origin }
    : null;
}

// The hosted Control Room serves the Living Map knowledge ledger only. It is off
// unless every setting below is present, and it never serves the local
// fixture authority or the engineering worker.
export function hostedControlRoom(environment: NodeJS.ProcessEnv = process.env) {
  const origin = environment.THREADFLO_CONTROL_ROOM_ORIGIN;
  if (environment.THREADFLO_CONTROL_ROOM_HOSTED !== "1" || environment.THREADFLO_ENGINEERING_STATE_DIR ||
      environment.THREADFLO_BRAIN_MODE === "fixture" || !environment.THREADFLO_ENGINEERING_FOUNDER_IDS?.trim() ||
      !origin || !/^https:\/\/[a-z0-9.-]+(?::\d{1,5})?$/.test(origin) || !hostedDatabaseSettings(environment)) return null;
  return { origin };
}

export type ControlRoomFounder = { id: string; origin: string; mode: "local" | "hosted" };

export async function requireControlRoomFounder(verifiedUser?: { id: string }): Promise<ControlRoomFounder | null> {
  const local = await requireEngineeringFounder(verifiedUser);
  if (local) return { ...local, mode: "local" };
  const hosted = hostedControlRoom();
  if (!hosted) return null;
  const requestHeaders = await headers();
  // Hosted access uses the browser session cookie only; bearer tokens are refused.
  if (requestHeaders.get("host") !== new URL(hosted.origin).host || requestHeaders.has("authorization")) return null;
  const user = verifiedUser ?? await getCurrentUser();
  if (!user || !isOperator(user.id) || !isOperator(user.id, process.env.THREADFLO_ENGINEERING_FOUNDER_IDS ?? "")) return null;
  if (!await sessionAssurance()) return null;
  return { id: user.id.toLowerCase(), origin: hosted.origin, mode: "hosted" };
}

// Hosted founders need a multi-factor session (aal2) unless the owner has
// explicitly accepted password-only access for a protected deployment.
async function sessionAssurance() {
  if (process.env.THREADFLO_CONTROL_ROOM_ALLOW_SINGLE_FACTOR === "1") return true;
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.auth.getClaims();
    return !error && data?.claims?.aal === "aal2";
  } catch { return false; }
}
