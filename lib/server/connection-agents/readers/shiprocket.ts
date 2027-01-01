/**
 * Reads Shiprocket and stores what it said, for the agents that tell about parcels. Reading only, and only for a business
 * that is signed in and has at least one Shiprocket agent released and switched on. Safe to repeat, and safe to stop half
 * way: each part is stored as it arrives, and a list of orders that was not finished goes on where it stopped.
 */
import { releasedOn } from "@/lib/connection-agents/released-on";
import { LAST_PAGE, listFailed, listOrders, listWeights, mustSignIn, oneOrder, readFailed, readShipments, session, shiprocketConfig, walletBalance } from "@/lib/integrations/providers/shiprocket";
import { ProviderError, loadRow, patchRow, quietRows, type Row } from "@/lib/integrations/providers/store";
import type { OperationalActor } from "@/lib/server/operational/authz";
import { salesDatabase } from "@/lib/server/sales-database";
import type { Db } from "../module";
import { recordParcels, type ParcelNews } from "../parcels";
import { agentStates } from "../state";
import { failedDelivery, hasReason, indiaDay, orderMoney, orderParcels, weightDifferences, type Failed } from "./shiprocket-parcels";

/** First guesses of ours, all of them. */
export const ONE_ORDER_LIMIT = 100;
const AT_ONCE = 4, ASK_AGAIN_MS = 20 * 3_600_000, ASK_FOR_DAYS = 90, WEIGHT_DAYS = 30, RUN_MS = 60_000, QUIET_MS = 20 * 60_000, LEFT_LASTS_MS = 86_400_000;
/** Shiprocket refuses changes older than 30 days. One less, because its 30 days end at this hour and ours begin at midnight. */
const CHANGED_DAYS = 29;
type Fetch = typeof fetch;
/** In the connection's last_read_summary: how far the orders were read, and the page to go on with when a read was stopped. */
type Progress = { upTo?: string; left?: { began: string; from: string; page: number } };
const unavailable = () => new ProviderError("What Shiprocket said could not be saved. Try again.", "storage_error", 503);

/** Whether any agent that reads Shiprocket is on for a business. While none is released, nothing is asked of the database. */
export async function shiprocketAgentOn(businessId: string, db?: Db): Promise<boolean> {
  if (!releasedOn(businessId, "shiprocket")) return false;
  // Asked for the business, not for a person: an agent only an owner sees still needs its parcels.
  const actor = { businessId, role: "owner", userId: "", businessGroupId: "", isDemo: false } as OperationalActor;
  const { states, connected } = await agentStates(actor, db ?? salesDatabase());
  return connected.has("shiprocket") && states.some(state => state.on && state.info.homes.includes("shiprocket"));
}

/** What the store holds of these parcels. A list that does not say why a delivery failed must not wipe out the reason a push gave. */
async function held(db: Db, row: Row, refs: string[]) {
  if (!refs.length) return new Map<string, { state: string; state_at: string | null; failure_reason: string | null }>();
  const { data, error } = await db.from("courier_parcels").select("parcel_ref,state,state_at,failure_reason").eq("business_id", row.business_id).eq("provider", "shiprocket").eq("provider_account_id", row.account_id).in("parcel_ref", refs);
  if (error) throw unavailable();
  return new Map(((data ?? []) as { parcel_ref: string; state: string; state_at: string | null; failure_reason: string | null }[]).map(one => [one.parcel_ref, one]));
}
async function withKnownReasons(db: Db, row: Row, parcels: ParcelNews[]) {
  const without = parcels.filter(one => hasReason(one.state) && !one.failureReason), before = await held(db, row, without.map(one => one.ref));
  for (const one of without) {
    const old = before.get(one.ref);
    if (old?.failure_reason && hasReason(old.state as ParcelNews["state"])) one.failureReason = old.failure_reason;
  }
  return parcels;
}

export type ReadResult = { ok: true; parcels: number; asked: number; finished: boolean };
/** Null: no agent is on, and nothing was asked of Shiprocket. Throws when something went wrong; what was read before that is stored. */
export async function readForAgents(businessId: string, { http = fetch, now = () => new Date(), until = Date.now() + RUN_MS }: { http?: Fetch; now?: () => Date; until?: number } = {}): Promise<ReadResult | null> {
  if (!await shiprocketAgentOn(businessId)) return null;
  if (!shiprocketConfig().configured) throw new ProviderError("Shiprocket is not set up in Threadflo yet", "not_configured", 503);
  const row = await loadRow(businessId, "shiprocket"), db = salesDatabase();
  if (!row) throw new ProviderError("Connect Shiprocket first", "not_connected", 409);
  const same = { account_id: row.account_id, created_at: row.created_at }, ask = session(row, http), began = now(), at = { p_business: businessId, p_provider: "shiprocket", p_account: row.account_id };
  const save = (parcels: ParcelNews[]) => recordParcels(db, { business: businessId, provider: "shiprocket", account: row.account_id, source: "read", parcels, at: now() }).catch(() => { throw unavailable(); });
  const rpc = async (name: string, args: object) => { const { data, error } = await db.rpc(name, { ...at, ...args }); if (error) throw unavailable(); return data as unknown; };
  const time = () => Date.now() < until;
  const progress: Progress = { ...((row.last_read_summary as { parcels?: Progress } | null)?.parcels ?? {}) }, summary: Record<string, unknown> = { ...(row.last_read_summary ?? {}) };
  const trouble: { first?: ProviderError } = {};
  /** When the list of changed orders was begun, once all of it was gone through. Only that moves last_read_at: the agents count days up to it. */
  let whole: string | undefined;
  let parcels = 0, asked = 0, finished = true;
  /** One part that fails leaves the others to go on, unless Shiprocket refused the sign-in, asked for a pause, or nothing can be saved. */
  const part = async (run: () => Promise<void>) => {
    try { await run(); }
    catch (error) {
      const known = error instanceof ProviderError ? error : new ProviderError("Shiprocket could not be read", "read_failed", 502);
      if (["reauthorise", "rate_limited", "storage_error"].includes(known.code)) throw known;
      trouble.first ??= known;
    }
  };
  try {
    await part(async () => { Object.assign(summary, await ask(token => readShipments(token, http))); });
    await part(async () => { await rpc("record_courier_wallet", { p_balance: await ask(token => walletBalance(token, http)), p_observed_at: now().toISOString() }); });
    await part(async () => {
      const rows: Record<string, unknown>[] = [], from = indiaDay(began, -WEIGHT_DAYS), to = indiaDay(began);
      let more = true, number = 0;
      while (more && number < LAST_PAGE && time()) { number += 1; const page = await ask(token => listWeights(token, { from, to, number }, http)); rows.push(...page.rows); more = page.more; }
      // Only a whole list may say that an older difference is no longer there.
      await rpc("record_courier_weight_differences", { p_rows: weightDifferences(rows, now()), p_observed_at: began.toISOString(), p_complete: !more });
    });
    const failed = new Map<string, Failed>(), seen = new Set<string>();
    await part(async () => {
      for (const bucket of ["requested", "pending"] as const) {
        let more = true;
        for (let number = 1; more && number <= LAST_PAGE && time(); number += 1) {
          const page = await ask(token => listFailed(token, { bucket, number }, http));
          for (const one of page.rows) { const found = failedDelivery(one, now()); if (found) failed.set(found.ref, found); }
          more = page.more;
        }
      }
    });
    await part(async () => {
      const going = progress.left && began.getTime() - Date.parse(progress.left.began) < LEFT_LASTS_MS ? progress.left : null, oldest = indiaDay(began, -CHANGED_DAYS);
      const left = going ?? { began: began.toISOString(), from: progress.upTo ? indiaDay(new Date(progress.upTo), -1) : oldest, page: 1 };
      if (left.from < oldest) left.from = oldest;
      let more = true;
      // Shiprocket gives no page after the last one: at 200 orders a page, a shop with more than 20,000 changed orders is read from here on.
      while (more && left.page <= LAST_PAGE && time()) {
        const page = await ask(token => listOrders(token, { from: left.from, to: indiaDay(began, 1), number: left.page }, http));
        const news = [...new Map(page.rows.flatMap(one => orderParcels(one, now(), failed)).map(one => [one.ref, one])).values()];
        parcels += await save(await withKnownReasons(db, row, news));
        for (const one of news) seen.add(one.ref);
        more = page.more; left.page += 1; progress.left = { ...left };
      }
      finished = !more || left.page > LAST_PAGE;
      if (finished) { progress.upTo = left.began; delete progress.left; }
      if (!more) whole = left.began;
    });
    await part(async () => {
      // Failed deliveries the order list did not bring: it was not finished, or this API user may not see orders.
      const rest = [...failed.values()].filter(one => !seen.has(one.ref)).map(one => one.news);
      for (let i = 0; i < rest.length; i += 200) {
        const some = rest.slice(i, i + 200), before = await held(db, row, some.map(one => one.ref));
        for (const one of some) { const old = before.get(one.ref); if (one.state === "failed" && old?.state === "failed" && old.state_at && (!one.stateAt || Date.parse(old.state_at) > Date.parse(one.stateAt))) one.stateAt = old.state_at; }
        parcels += await save(await withKnownReasons(db, row, some));
      }
    });
    await part(async () => {
      if (!time() || trouble.first?.code === "orders_not_allowed") return;
      const refs = await rpc("courier_parcels_to_ask", { p_asked_before: new Date(began.getTime() - ASK_AGAIN_MS).toISOString(), p_since: new Date(began.getTime() - ASK_FOR_DAYS * 86_400_000).toISOString(), p_limit: ONE_ORDER_LIMIT });
      const waiting = (Array.isArray(refs) ? refs : []).filter((ref): ref is string => typeof ref === "string").slice(0, ONE_ORDER_LIMIT);
      for (let i = 0; i < waiting.length && time(); i += AT_ONCE * 5) {
        const some = waiting.slice(i, i + AT_ONCE * 5), news: ParcelNews[] = [], done: string[] = [];
        let wrong: unknown = null;
        for (let j = 0; j < some.length && !wrong; j += AT_ONCE) await Promise.all(some.slice(j, j + AT_ONCE).map(async ref => {
          asked += 1;
          try { news.push(...orderMoney(await ask(token => oneOrder(token, ref, http)), now()).filter(one => one.ref === ref)); done.push(ref); }
          // An order Shiprocket does not know has had its turn.
          catch (error) { if (error instanceof ProviderError && error.code === "order_unknown") done.push(ref); else wrong = error; }
        }));
        await save(news);
        if (done.length) await rpc("courier_parcels_asked", { p_refs: done, p_asked_at: now().toISOString() });
        if (wrong) throw wrong;
      }
    });
    if (trouble.first) throw trouble.first;
    await patchRow(businessId, "shiprocket", { ...(whole ? { last_read_at: whole } : {}), last_read_summary: { ...summary, parcels: progress }, last_error: null }, same);
    return { ok: true, parcels, asked, finished };
  } catch (error) {
    // "Updated 4:10 pm" is about parcels: it moves only when every changed order was read.
    await patchRow(businessId, "shiprocket", { ...readFailed(error), last_read_summary: { ...summary, parcels: progress }, ...(whole ? { last_read_at: whole } : {}) }, same);
    throw error;
  }
}

/**
 * The timer's work. A shop anyone read in the last 20 minutes waits for the next turn, and the one left alone longest goes first.
 * While THREADFLO_CONNECTION_AGENTS is blank it asks the database nothing. A shop whose sign-in ended and who did not tick
 * "Keep Threadflo signed in" is left alone: its page already asks the owner to sign in.
 */
export async function readDue(until: number, http: Fetch = fetch) {
  const done = { read: 0, failed: 0, left: 0 };
  if (!(process.env.THREADFLO_CONNECTION_AGENTS ?? "").trim() || !shiprocketConfig().configured) return done;
  const due = (await quietRows("shiprocket", new Date(Date.now() - QUIET_MS).toISOString())).filter(row => releasedOn(row.business_id, "shiprocket"));
  for (const [i, { business_id }] of due.entries()) {
    if (Date.now() >= until) { done.left = due.length - i; break; }
    try {
      const row = await loadRow(business_id, "shiprocket");
      if (row && !mustSignIn(row) && await readForAgents(business_id, { http })) done.read += 1;
    } catch { done.failed += 1; /* readForAgents has written why on the shop's own page. */ }
  }
  return done;
}
