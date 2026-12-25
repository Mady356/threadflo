import { apply, emptyState, DEFAULT_POLICY } from "./engine";
import type {
  Actor,
  Command,
  CommandResult,
  WorkerPolicy,
  WorkerState,
} from "./types";

/** One accepted command, as it would be appended to the log. Rejections and replays are not logged. */
export type LoggedCommand = {
  actor: Actor;
  key: string;
  command: Command;
  now: number;
};

/**
 * Storage boundary. A hosted implementation would map `commit` to one
 * transaction that checks the revision (see docs/agents/handoff-worker-schema.sql.md).
 */
export interface HandoffWorkerStore {
  load(): { state: WorkerState; log: readonly LoggedCommand[] };
  /** Compare-and-set on `state.revision`. Returns false when another writer committed first. */
  commit(
    expectedRevision: number,
    next: WorkerState,
    entry: LoggedCommand,
  ): boolean;
}

export class MemoryStore implements HandoffWorkerStore {
  private state: WorkerState = emptyState();
  private log: LoggedCommand[] = [];

  /** Start from an existing snapshot (tests and offline review only). */
  static seeded(state: WorkerState) {
    const store = new MemoryStore();
    store.state = structuredClone(state);
    return store;
  }

  load() {
    return {
      state: structuredClone(this.state),
      log: structuredClone(this.log),
    };
  }

  commit(expectedRevision: number, next: WorkerState, entry: LoggedCommand) {
    if (this.state.revision !== expectedRevision) return false;
    this.state = structuredClone(next);
    this.log.push(structuredClone(entry));
    return true;
  }
}

export class HandoffWorkerService {
  constructor(
    private readonly store: HandoffWorkerStore,
    private readonly policy: WorkerPolicy = DEFAULT_POLICY,
  ) {}

  /** Optimistic dispatch: reload and re-decide when another writer wins the revision. */
  dispatch(
    actor: Actor,
    key: string,
    command: Command,
    now: number,
  ): CommandResult {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const { state } = this.store.load();
      const applied = apply(state, actor, key, command, now, this.policy);
      if (!applied.changed) return applied.result;
      if (
        this.store.commit(state.revision, applied.state, {
          actor,
          key,
          command,
          now,
        })
      )
        return applied.result;
    }
    return { ok: false, code: "store_conflict" };
  }

  state() {
    return this.store.load().state;
  }
}

/** Rebuild state from the command log. Duplicate entries are absorbed by idempotency receipts. */
export function rebuild(
  log: readonly LoggedCommand[],
  policy: WorkerPolicy,
): WorkerState {
  let state = emptyState();
  for (const entry of log)
    state = apply(
      state,
      entry.actor,
      entry.key,
      entry.command,
      entry.now,
      policy,
    ).state;
  return state;
}
