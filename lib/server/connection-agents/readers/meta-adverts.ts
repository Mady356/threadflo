/**
 * Stores the adverts that are running and what each spent yesterday, for "Adverts for sold-out pieces" (27). It runs when Meta ads is
 * refreshed on its own screen and on the shared timer in the morning (readers/timer.ts), and only while 27 is released and on. Which requests it can build: lib/integrations/meta-ads/adverts.ts, two reads.
 */
import { releasedAgents } from "@/lib/connection-agents/release";
import { readRunningAdverts } from "@/lib/integrations/meta-ads/adverts";
import { advertReader, metaConfig } from "@/lib/integrations/meta-ads/meta";
import { salesDatabase } from "@/lib/server/sales-database";
import { agentOn } from "../agent-on";

const KEY = "adverts-sold-out";
/** One business. Null: nothing was asked, because it is off, not connected, or its advert account is not in rupees. */
export async function readAdverts(business: string, http: typeof fetch = fetch, now = new Date()): Promise<{ adverts: number } | null> {
  if (!await agentOn(business, KEY)) return null;
  const reader = await advertReader(business, http);
  if (!reader || reader.currency !== "INR") return null;
  const adverts = await readRunningAdverts(reader.get, now);
  const { error } = await salesDatabase().rpc("record_meta_adverts", { p_business: business, p_account: reader.account, p_observed_at: now.toISOString(), p_adverts: adverts });
  if (error) throw new Error("What Meta sent could not be saved.");
  return { adverts: adverts.length };
}

/** For the shared timer, which calls it in the morning only: every business that has it on, one after the other. No new one is begun after `until`. */
export async function readAdvertsDue(until: number, http: typeof fetch = fetch) {
  const done = { read: 0, failed: 0, left: 0 };
  if (!(process.env.THREADFLO_CONNECTION_AGENTS ?? "").trim() || !metaConfig().configured) return done;
  const { data, error } = await salesDatabase().from("meta_ads_connections").select("business_id");
  if (error) throw new Error("The Meta connections could not be listed.");
  const due = ((data ?? []) as { business_id: string }[]).filter(row => releasedAgents(row.business_id).has(KEY));
  for (const [i, row] of due.entries()) {
    if (Date.now() >= until) { done.left = due.length - i; break; }
    try { if (await readAdverts(row.business_id, http)) done.read += 1; } catch { done.failed += 1; }
  }
  return done;
}
