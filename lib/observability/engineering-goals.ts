import { openState } from "@/scripts/engineering-control-plane/local-state.mjs";
import { GoalStore } from "@/scripts/engineering-control-plane/phase2/state.mjs";

export { requireEngineeringFounder } from "@/lib/observability/engineering-access";

export const engineeringGoalId = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function withGoalStore<T>(callback: (store: GoalStore) => T): T {
  const root = process.env.THREADFLO_ENGINEERING_STATE_DIR;
  if (!root) throw new Error("workspace_unavailable");
  const { store } = openState(root, GoalStore);
  try { return callback(store as GoalStore); }
  finally { store.close(); }
}
