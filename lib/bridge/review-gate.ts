import type { BridgeStore, BridgeTable, Filter } from "./store";

/**
 * Review first. In 'review' mode an automatic Tally entry is only prepared and
 * sent once an owner has released it: the pumps take rows created before
 * `released_through` and leave newer ones pending. 'live' has no gate.
 */
export type AutomationGate = { hold: false } | { hold: true; before: string | null };
export type AutomationMode = "live" | "review";

export const OPEN_GATE: AutomationGate = { hold: false };

export function automationGate(row: { mode?: string | null; released_through?: string | null } | null | undefined): AutomationGate {
  if (row?.mode !== "review") return OPEN_GATE;
  return { hold: true, before: row.released_through ?? null };
}

/** True when this pending row may be sent now. */
export function released(gate: AutomationGate, createdAt: string) {
  return !gate.hold || (!!gate.before && Date.parse(createdAt) < Date.parse(gate.before));
}

/**
 * The oldest outbox rows a pump may work on. Rows already being checked
 * (`inFlight`) always continue, so switching to review never strands a
 * half-finished entry. With no gate this is the original single read.
 */
export async function gatedOutbox<T extends { id: string }>(
  store: BridgeStore,
  table: BridgeTable,
  filter: Filter,
  gate: AutomationGate,
  options: { limit: number; pending: string[]; inFlight: string[] },
): Promise<T[]> {
  const order = [{ column: "created_at" }];
  if (!gate.hold) return store.select<T>(table, { ...filter, status: [...options.pending, ...options.inFlight] }, { limit: options.limit, order });
  const [free, running] = await Promise.all([
    gate.before ? store.select<T>(table, { ...filter, status: options.pending, created_at: { lt: gate.before } }, { limit: options.limit, order }) : Promise.resolve([] as T[]),
    options.inFlight.length ? store.select<T>(table, { ...filter, status: options.inFlight }, { limit: options.limit, order }) : Promise.resolve([] as T[]),
  ]);
  const seen = new Set<string>();
  return [...running, ...free].filter((row) => !seen.has(row.id) && seen.add(row.id)).slice(0, options.limit);
}
