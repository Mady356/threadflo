/**
 * What every reader shares: whether anything that needs it is on for a business, and the timer's turns, one business after another.
 */
import type { Connection } from "@/lib/connection-agents/registry";
import { namedBusinesses } from "@/lib/connection-agents/release";
import { readersOf, releasedOn } from "@/lib/connection-agents/released-on";
import { quietRows, type Provider } from "@/lib/integrations/providers/store";
import type { OperationalActor } from "@/lib/server/operational/authz";
import { salesDatabase } from "@/lib/server/sales-database";
import type { Db } from "../module";
import { agentStates } from "../state";

/** The business's connections when an agent that needs this one read is released, connected and on, and this one is there. While none is released, nothing is asked of the database. */
export async function neededOn(business: string, connection: Connection, db?: Db): Promise<Map<Connection, string> | null> {
  if (!releasedOn(business, connection)) return null;
  // Asked for the business, not for a person: an agent only an owner sees still needs its store filled.
  const actor = { businessId: business, role: "owner", userId: "", businessGroupId: "", isDemo: false } as OperationalActor;
  const { states, connected } = await agentStates(actor, db ?? salesDatabase()), keys = readersOf(connection);
  return connected.has(connection) && states.some(state => state.on && keys.includes(state.info.key)) ? connected : null;
}

/** read: gone through. failed: it went wrong, and the shop's own page says why. left: no time; they go first next time. */
export type Turns = { read: number; failed: number; left: number };
export const noTurns = (): Turns => ({ read: 0, failed: 0, left: 0 });
/** One business after another; none is begun after `until`. `read` answers false when there was nothing to read. */
export async function inTurn(businesses: string[], until: number, read: (business: string) => Promise<boolean>): Promise<Turns> {
  const done = noTurns();
  for (const [i, business] of businesses.entries()) {
    if (Date.now() >= until) { done.left = businesses.length - i; break; }
    try { if (await read(business)) done.read += 1; } catch { done.failed += 1; }
  }
  return done;
}
/** The businesses the setting releases an agent for that needs this connection. */
export const releasedFor = (connection: Connection) => namedBusinesses().filter(business => releasedOn(business, connection));

/** A shop anyone read in the last 20 minutes waits for the next turn. */
const QUIET_MS = 20 * 60_000;
/** Those of them whose connection was left alone for 20 minutes, the one left alone the longest first. */
export async function quietFor(connection: Provider & Connection) {
  const released = releasedFor(connection);
  return released.length ? quietRows(connection, new Date(Date.now() - QUIET_MS).toISOString(), released) : [];
}
