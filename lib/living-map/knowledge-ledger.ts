import { openState } from "@/scripts/engineering-control-plane/local-state.mjs";
import { WorkspaceStore } from "@/scripts/engineering-control-plane/phase4/state.mjs";
import { withHostedLedger, type HostedRun } from "./hosted-ledger";
import { SharedKnowledge } from "./shared-knowledge";

export type LedgerMode = "local" | "hosted";

// Local: the founder's private SQLite state directory, as before.
// Hosted: Postgres-backed copy of the knowledge ledger; see hosted-ledger.ts.
export async function withKnowledge<T>(mode: LedgerMode, write: boolean, run: HostedRun<T>): Promise<T> {
  if (mode === "hosted") return withHostedLedger(write, run);
  const directory = process.env.THREADFLO_ENGINEERING_STATE_DIR;
  if (!directory) throw new Error("knowledge_unavailable");
  const { store, root } = openState(directory, SharedKnowledge);
  try {
    const { store: goals } = openState(directory, WorkspaceStore);
    try { return await run(store as SharedKnowledge, goals as WorkspaceStore, root); }
    finally { goals.close(); }
  } finally { store.close(); }
}

// Engineering handoffs and transitions write the local worker ledger. They are
// never available from the hosted Control Room.
export function requireLocalEngineering(mode: LedgerMode) {
  if (mode !== "local") throw new Error("engineering_local_only");
}
