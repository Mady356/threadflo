import { headers } from "next/headers";
import { requireOperatorUser } from "@/lib/observability/access";
import { isOperator } from "@/lib/observability/operators";
import { openState } from "@/scripts/engineering-control-plane/local-state.mjs";
import { GoalStore } from "@/scripts/engineering-control-plane/phase2/state.mjs";

export const engineeringGoalId = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export async function requireEngineeringFounder(verifiedOperator?: { id: string }) {
  const origin = process.env.THREADFLO_ENGINEERING_ORIGIN;
  if (process.env.SATVASEEKR_APP_ENV !== "development" || process.env.VERCEL || process.env.VERCEL_ENV || !origin || !/^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(origin)
    || !process.env.THREADFLO_ENGINEERING_STATE_DIR) return null;
  const host = (await headers()).get("host");
  if (host !== new URL(origin).host) return null;
  const user = verifiedOperator ?? await requireOperatorUser();
  return user && isOperator(user.id, process.env.THREADFLO_ENGINEERING_FOUNDER_IDS ?? "")
    ? { id: user.id.toLowerCase(), origin }
    : null;
}

export function withGoalStore<T>(callback: (store: GoalStore) => T): T {
  const root = process.env.THREADFLO_ENGINEERING_STATE_DIR;
  if (!root) throw new Error("workspace_unavailable");
  const { store } = openState(root, GoalStore);
  try { return callback(store as GoalStore); }
  finally { store.close(); }
}
