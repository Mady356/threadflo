/**
 * Reads where a shop's Delhivery parcels are, and hands them to the shared parcel store. Reading only: the one request
 * it can cause is the tracking read in lib/integrations/providers/delhivery.ts. It does nothing at all unless one of the
 * agents that live on Delhivery is released for the business and switched on.
 */
import { ProviderError, loadRow, open, patchRow } from "@/lib/integrations/providers/store";
import { MOST_WAYBILLS, TOKEN_REFUSED, cleanWaybill, connect, disconnect, readNow, trackMany, type Tracked } from "@/lib/integrations/providers/delhivery";
import { releasedAgents } from "@/lib/connection-agents/release";
import { salesDatabase } from "@/lib/server/sales-database";
import type { Db } from "../module";
import { recordParcels, type ParcelNews, type ParcelState } from "../parcels";
import { chunks, shopifyWaybills } from "../waybills";
import { inTurn, neededOn, quietFor } from "./turns";

/** Delhivery allows 750 calls in 5 minutes. One run stays far below it, and below what one web request may take. */
export const MOST_CALLS = 10;
const MOST_MS = 45_000;
/** Delivered, back, lost and cancelled are the end: nothing more is asked about those. */
export const UNFINISHED: ParcelState[] = ["unknown", "booked", "picked_up", "moving", "out_for_delivery", "failed", "returning", "damaged"];

/**
 * Delhivery's status and status type, as its own pages list them (Forward: /reference/prepaid-and-cod-shipments, pickups
 * from a customer: /reference/reverse-pickups, both on delhivery-express-api-doc.readme.io, read 1 Jan 2027). "Lost" and
 * the longer return words are from https://help.delhivery.com/docs/track-orders; how the answer spells them is not
 * confirmed. Anything else is "unknown": Delhivery's word is kept, and no state is guessed from it.
 */
export function parcelState(one: Pick<Tracked, "type" | "status" | "tries">): ParcelState {
  const type = (one.type ?? "").toUpperCase(), status = (one.status ?? "").toLowerCase().replace(/[^a-z]/g, "");
  if (status === "lost" || type === "LT") return "lost";
  if (status === "damaged") return "damaged";
  if (["canceled", "cancelled", "closed"].includes(status)) return "cancelled";
  if (["rto", "dto", "rtoreturned", "rtodelivered"].includes(status)) return "returned";
  if (["rtointransit", "rtoinitiated"].includes(status)) return "returning";
  if (type === "RT" || type === "PU") return ["intransit", "pending", "dispatched"].includes(status) ? "returning" : status === "delivered" ? "returned" : "unknown";
  if (type === "PP") return ["open", "scheduled", "dispatched"].includes(status) ? "booked" : "unknown";
  if (status === "delivered") return "delivered";
  if (status === "undelivered" || status === "notdelivered") return "failed";
  if (["manifested", "notpicked"].includes(status)) return "booked";
  if (status === "intransit") return "moving";
  if (status === "dispatched") return "out_for_delivery";
  // "Has reached the delivery centre but not yet dispatched". Once it has been out and is waiting there again, that try failed.
  if (status === "pending") return (one.tries ?? 0) > 0 ? "failed" : "moving";
  return "unknown";
}
/** Two of Delhivery's statuses are short forms no shop owner would say. Its own pages explain them in these words. */
const words: Record<string, string> = { RTO: "Returned to origin", DTO: "Accepted back by the shop" };

/** One answer, as the parcel store takes it. */
export function parcelNews(one: Tracked, orderRef?: string): ParcelNews {
  const state = parcelState(one), at = one.at ?? undefined, last = [one.at, ...one.scans.map(scan => scan.at)].filter((value): value is string => Boolean(value)).sort().at(-1);
  const first = (test: (scan: Tracked["scans"][number]) => boolean) => one.scans.filter(test).map(scan => scan.at).sort()[0];
  const said = one.status ? words[one.status.toUpperCase()] ?? one.status : "";
  return {
    ref: one.waybill, waybill: one.waybill, courier: "Delhivery", ...(orderRef && { orderRef }), ...(one.cashOnDelivery !== null && { cashOnDelivery: one.cashOnDelivery }), ...(one.collect !== null && { collect: one.collect }),
    state, stateWords: [said, one.place].filter(Boolean).join(" · ") || undefined, stateAt: at,
    bookedAt: first(scan => /^manifested$/i.test(scan.scan ?? "")) ?? (state === "booked" ? at : undefined),
    // Delhivery fills this in before the parcel is picked up too, so it counts only once the parcel has moved.
    pickedUpAt: ["unknown", "booked", "cancelled"].includes(state) ? undefined : one.pickedUpAt ?? undefined,
    deliveredAt: state === "delivered" ? at : undefined, returnedAt: state === "returned" ? one.returnedAt ?? at : undefined,
    returnStartedAt: state === "returning" || state === "returned" ? first(scan => scan.type?.toUpperCase() === "RT") ?? (state === "returning" ? at : undefined) : undefined,
    lastScanAt: last, tries: one.tries ?? undefined, failureReason: state === "failed" ? one.remark ?? undefined : undefined,
  };
}

/** The waybills to ask about, the ones never asked about first, then the ones left alone the longest. With each, its order's own number when Shopify gave it. */
async function due(db: Db, business: string, account: string, shop: string | undefined, now: Date) {
  const list = new Map<string, string | undefined>(), sent = await shopifyWaybills(db, business, shop, now), known = new Set<string>();
  const stop = () => new ProviderError("Parcels could not be read from Threadflo. Try again.", "storage_error", 503);
  // A number already in the store is followed from there, or is finished, or is a parcel booked through Shiprocket, whose token is the one that knows it.
  for (const part of chunks([...sent.keys()], 200)) {
    const { data, error } = await db.from("courier_parcels").select("waybill").eq("business_id", business).in("waybill", part);
    if (error) throw stop();
    for (const row of (data ?? []) as { waybill: string }[]) known.add(row.waybill);
  }
  for (const [waybill, order] of sent) if (!known.has(waybill)) list.set(waybill, order);
  const { data, error } = await db.from("courier_parcels").select("waybill").eq("business_id", business).eq("provider", "delhivery").eq("provider_account_id", account)
    .in("state", UNFINISHED).order("observed_at", { ascending: true }).limit(1000);
  if (error) throw stop();
  for (const row of (data ?? []) as { waybill: string | null }[]) if (row.waybill && /^\d{8,30}$/.test(row.waybill) && !list.has(row.waybill)) list.set(row.waybill, sent.get(row.waybill));
  return list;
}

export type DelhiveryRun = { asked: number; found: number; complete: boolean };
/**
 * Reads one business's unfinished Delhivery parcels. Null: no agent needs it, and nothing was asked of Delhivery.
 * `last_read_at` and `last_read_summary.parcels.upTo` say when the run began, and move only after the whole list was asked
 * about: 11 and 13 count days up to the earlier of the two (readTo in parcels.ts), as they do for Shiprocket. A run that
 * stopped, was refused or was cut short leaves both where they were.
 */
export async function readDelhiveryParcels(business: string, { http = fetch, db = salesDatabase(), now = new Date() }: { http?: typeof fetch; db?: Db; now?: Date } = {}): Promise<DelhiveryRun | null> {
  const connected = await neededOn(business, "delhivery", db);
  if (!connected) return null;
  const row = await loadRow(business, "delhivery");
  if (!row) return null;
  try {
    const token = open(row.access_ciphertext), list = await due(db, business, row.account_id, connected.get("shopify"), now), started = Date.now();
    // The waybill the shop gave when it connected is asked about too, as the screen's "Waybill checked". It is not one of the shop's orders, so it is not stored as a parcel.
    let checked = "";
    try { checked = cleanWaybill(row.last_read_summary?.waybill); } catch { /* an older connection without one */ }
    const all = [...new Set([...(checked ? [checked] : []), ...list.keys()])], groups = chunks(all, MOST_WAYBILLS);
    let summary: Record<string, unknown> = { ...row.last_read_summary }, asked = 0, found = 0;
    for (const group of groups.slice(0, MOST_CALLS)) {
      if (Date.now() - started > MOST_MS) break;
      const answers = new Map((await trackMany(token, group, http)).map(one => [one.waybill, one]));
      for (const one of answers.values()) if (one.client && row.account_id !== one.client && row.account_id !== "Not shown by Delhivery")
        throw new ProviderError("Delhivery answered for a different account. Connect again.", "account_mismatch", 403);
      const check = answers.get(checked);
      if (check) summary = { ...summary, waybill: checked, shipmentStatus: check.status, statusAt: check.at };
      // One Delhivery does not know is stored with no news, so that it takes its turn after the others next time.
      const parcels = group.filter(waybill => list.has(waybill)).map(waybill => { const one = answers.get(waybill), order = list.get(waybill); return one ? parcelNews(one, order) : { ref: waybill, waybill, courier: "Delhivery", ...(order && { orderRef: order }) }; });
      await recordParcels(db, { business, provider: "delhivery", account: row.account_id, source: "read", parcels, at: now });
      asked += group.length; found += answers.size;
    }
    if (!list.size && !found) throw new ProviderError("No shipment found in this account.", "waybill_not_found", 404);
    const complete = asked === all.length;
    await patchRow(business, "delhivery", { ...(complete && { last_read_at: now.toISOString() }), last_read_summary: { ...summary, ...(complete && { parcels: { upTo: now.toISOString() } }) }, last_error: null }, row);
    return { asked, found, complete };
  } catch (error) {
    await patchRow(business, "delhivery", { last_error: error instanceof ProviderError ? error.message : "Delhivery could not be read" }, row);
    throw error;
  }
}

/** The timer's work for Delhivery. A shop whose token was refused is left alone: its page already asks the owner for a new one. */
export const readDelhiveryDue = async (until: number, http: typeof fetch = fetch) =>
  inTurn((await quietFor("delhivery")).filter(row => row.last_error !== TOKEN_REFUSED).map(row => row.business_id), until, async business => Boolean(await readDelhiveryParcels(business, { http })));

/** "Read again now" on the Delhivery screen. While nothing is on it is what it always was: the one waybill, asked about again. */
export async function refreshDelhivery(business: string, http: typeof fetch = fetch) {
  return (await readDelhiveryParcels(business, { http })) ? { ok: true as const } : readNow(business, http);
}
/** Connecting checks one waybill, which is not a reading of the shop's parcels. So where agents are already on, the parcels are read before any day is counted. */
export async function connectDelhivery(input: Parameters<typeof connect>[0], http: typeof fetch = fetch) {
  const done = await connect(input, http);
  if (await neededOn(input.businessId, "delhivery").catch(() => null)) {
    await patchRow(input.businessId, "delhivery", { last_read_at: null });
    await readDelhiveryParcels(input.businessId, { http }).catch(() => { /* the connection holds, and its screen says what went wrong */ });
  }
  return done;
}
/** Where agents were released, the parcels that were read go with the connection, together or not at all. */
export async function disconnectDelhivery(business: string) {
  if (releasedAgents(business).size) {
    const { error } = await salesDatabase().rpc("forget_courier", { p_business: business, p_provider: "delhivery" });
    if (!error) return { revokedAtProvider: false };
  }
  return disconnect(business);
}
