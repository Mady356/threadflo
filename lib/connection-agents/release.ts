/**
 * Which businesses may switch on which agents (lib/connection-agents/registry.ts). Threadflo's own switch, above the owner's.
 *
 * THREADFLO_CONNECTION_AGENTS is read on the server only:
 *   unset or blank              off for everyone (the default)
 *   <business id>               that business may switch on any agent
 *   <business id>:key+key       that business may switch on only those
 * Entries are separated by commas. There is no word for "every business": each one is named.
 * Anything that is not a business id or a known key is ignored, so a typing mistake leaves things off.
 */
import { AGENTS, isAgentKey } from "./registry";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Every business the setting names, whatever it names for it. Empty while it is blank. */
export const namedBusinesses = (setting = process.env.THREADFLO_CONNECTION_AGENTS): string[] =>
  [...new Set((setting || "").toLowerCase().split(",").map(entry => entry.trim().split(":")[0]).filter(id => UUID.test(id)))];

export function releasedAgents(business: string, setting = process.env.THREADFLO_CONNECTION_AGENTS): Set<string> {
  const id = business.trim().toLowerCase(), released = new Set<string>();
  if (!UUID.test(id)) return released;
  for (const entry of (setting || "").toLowerCase().split(",")) {
    const [who, keys, ...rest] = entry.trim().split(":");
    if (who !== id || rest.length) continue;
    if (keys === undefined) { for (const item of AGENTS) released.add(item.key); continue; }
    for (const key of keys.split("+")) if (isAgentKey(key)) released.add(key);
  }
  return released;
}
