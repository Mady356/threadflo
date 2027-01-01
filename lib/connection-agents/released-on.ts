import { AGENTS, type Connection } from "./registry";
import { releasedAgents } from "./release";

/**
 * Agents that live on one connection and also use what another one's reader stored: 24 explains a bank line with a
 * courier's payout or Razorpay's, and 26 adds Razorpay's fees. So that none is silently missing its part, they start that
 * reader too. Each says so on its own switch page. "Orders that need you" (1) is not here: its page promises that it reads
 * nothing new, so it shows only what the others had read.
 */
const ALSO_READ: Partial<Record<Connection, string[]>> = { shiprocket: ["bank-lines"], razorpay: ["bank-lines", "sending-costs"] };
/** The keys of every agent that needs this connection read. */
export const readersOf = (connection: Connection): string[] => AGENTS.filter(info => info.homes.includes(connection) || ALSO_READ[connection]?.includes(info.key)).map(info => info.key);

/** Whether Threadflo released any agent that needs this connection read for the business. Asks nobody: it reads the one setting. */
export function releasedOn(business: string, connection: Connection, setting = process.env.THREADFLO_CONNECTION_AGENTS): boolean {
  const released = releasedAgents(business, setting);
  return released.size > 0 && readersOf(connection).some(key => released.has(key));
}
