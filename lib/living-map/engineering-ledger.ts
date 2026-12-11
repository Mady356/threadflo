import { openState } from "@/scripts/engineering-control-plane/local-state.mjs";
import { WorkspaceStore } from "@/scripts/engineering-control-plane/phase4/state.mjs";
import { hostedHqConfig } from "@/lib/observability/hosted-hq-config";
import { SharedKnowledge } from "./shared-knowledge";
import { withHostedLedger } from "./hosted-ledger";

export async function withEngineeringLedger<T>(write: boolean,
  run: (store: SharedKnowledge, goals: WorkspaceStore, localRoot: string | null) => T | Promise<T>): Promise<T> {
  if (hostedHqConfig()) return withHostedLedger(write, (store, goals) => run(store, goals, null));
  const directory = process.env.THREADFLO_ENGINEERING_STATE_DIR;
  if (!directory || process.env.VERCEL || process.env.VERCEL_ENV) throw new Error("workspace_unavailable");
  const { store, root } = openState(directory, SharedKnowledge);
  try {
    const { store: goals } = openState(directory, WorkspaceStore);
    try { return await run(store as SharedKnowledge, goals as WorkspaceStore, root); }
    finally { goals.close(); }
  } finally { store.close(); }
}
