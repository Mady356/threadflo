import type { Pool } from "pg";
import { linkOf, pilotsView } from "./rules";
import { linkRow, pilotShops, pilotsStored, problemsSeen, storedCounts } from "./store";
import { emptyLink, type PilotsView } from "./view";

/**
 * What the Pilots page reads (docs/architecture/hq-pilots.md): the shops the founders listed, and the newest counts the
 * app sent about them. HQ reads its own database only. It never connects to the app's.
 */

const empty = (state: PilotsView["state"]): PilotsView => ({ state, sample: false, tiles: [], improve: [], link: emptyLink, unread: [], window: null, readAt: null });

/** Everything the page shows. Never throws. */
export async function pilotsPage(db: Pool | null, now: string = new Date().toISOString()): Promise<PilotsView> {
  if (!db) return empty("unavailable");
  try {
    if (!(await pilotsStored(db))) return empty("unstored");
    const [shops, counts, seen, link] = await Promise.all([pilotShops(db), storedCounts(db), problemsSeen(db), linkRow(db)]);
    return pilotsView({ shops, counts, seen, link: linkOf(link, now), now });
  } catch (error) {
    console.error("[hq-pilots] view", (error as { code?: unknown })?.code ?? "unknown");
    return empty("unavailable");
  }
}
