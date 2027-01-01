import { AGENTS, type Connection } from "./registry";
import { releasedAgents } from "./release";

/** Whether Threadflo released any agent that lives on this connection for the business. Asks nobody: it reads the one setting. */
export function releasedOn(business: string, connection: Connection, setting = process.env.THREADFLO_CONNECTION_AGENTS): boolean {
  const released = releasedAgents(business, setting);
  return released.size > 0 && AGENTS.some(info => info.homes.includes(connection) && released.has(info.key));
}
