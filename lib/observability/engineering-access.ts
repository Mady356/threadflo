import { headers } from "next/headers";
import { getCurrentUser } from "@/lib/server/auth";
import { isOperator } from "@/lib/observability/operators";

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
