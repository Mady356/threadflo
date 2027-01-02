/**
 * Parcel news Shiprocket sends by itself. The shop pastes an address and a token into Shiprocket's own panel, and Shiprocket
 * posts every change of a parcel to it. Source: https://apidocs.shiprocket.in/guides/webhooks/ (read 1 January 2027).
 * There is no signature: the address holds an id nobody can guess, and the token comes back in the x-api-key header. News may
 * come twice or out of order, and is not sent again, so the reader (readers/shiprocket.ts) still reads everything.
 * Threadflo stores the token only as a hash. It is shown once, to the owner who made it.
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { releasedOn } from "@/lib/connection-agents/released-on";
import { ProviderError, loadRow } from "@/lib/integrations/providers/store";
import { appUrl } from "@/lib/marketing";
import { salesDatabase } from "@/lib/server/sales-database";
import type { Db } from "./module";
import { recordParcels, type ParcelNews } from "./parcels";
import { shiprocketAgentOn } from "./readers/shiprocket";
import { obj, pushedParcel } from "./readers/shiprocket-parcels";

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/, TABLE = "courier_news_addresses";
/** Shiprocket refuses an address with its own name in it, and asks for none with the letters s-r or k-r together. An id has neither letter pair. */
export const newsAddress = (id: string) => appUrl(`/api/parcel-news/${id}`);
const hash = (token: string) => createHash("sha256").update(token).digest("hex");
const same = (a: string, b: string) => timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));

export type NewsBlock = { address: string; madeAt: string; lastNewsAt: string | null };
/** What the Shiprocket screen may show. Undefined while nothing that reads Shiprocket is released, and then the database is not asked. Never the token. */
export async function readingOf(businessId: string, connected: boolean): Promise<{ on: boolean; news: NewsBlock | null } | undefined> {
  if (!releasedOn(businessId, "shiprocket")) return undefined;
  if (!connected) return { on: false, news: null };
  const db = salesDatabase(), [on, found] = await Promise.all([shiprocketAgentOn(businessId, db), db.from(TABLE).select("id,made_at,last_news_at").eq("business_id", businessId).eq("provider", "shiprocket").maybeSingle()]);
  const row = found.error ? null : (found.data as { id: string; made_at: string; last_news_at: string | null } | null);
  return { on, news: row ? { address: newsAddress(row.id), madeAt: row.made_at, lastNewsAt: row.last_news_at } : null };
}

/** Makes the address and its token, or a new token for the address that is there: the old one stops working at once. */
export async function makeNewsToken(businessId: string): Promise<{ address: string; token: string }> {
  // Shiprocket tries the address when it is saved there, and it answers only while something is switched on to use the news.
  if (!await shiprocketAgentOn(businessId)) throw new ProviderError("Turn on at least one line under What Threadflo tells you first.", "nothing_on", 409);
  const row = await loadRow(businessId, "shiprocket");
  if (!row) throw new ProviderError("Connect Shiprocket first", "not_connected", 409);
  const token = randomBytes(32).toString("hex");
  const { data, error } = await salesDatabase().rpc("make_courier_news_address", { p_business: businessId, p_provider: "shiprocket", p_account: row.account_id, p_token_hash: hash(token) });
  if (error || typeof data !== "string") throw new ProviderError("The address could not be made. Try again.", "storage_error", 503);
  return { address: newsAddress(data), token };
}

/** The stored parcel a push is about. The waybill settles it for an order sent in several parcels; otherwise it is the order's own. */
async function parcelRef(db: Db, where: { business: string; account: string }, pushed: { order: string; waybill: string; news: Omit<ParcelNews, "ref"> }): Promise<string | null> {
  const held = () => db.from("courier_parcels").select("parcel_ref,waybill").eq("business_id", where.business).eq("provider", "shiprocket").eq("provider_account_id", where.account);
  const [byWaybill, byOrder] = await Promise.all([held().eq("waybill", pushed.waybill).limit(2), held().eq("parcel_ref", pushed.order).limit(1)]);
  if (byWaybill.error || byOrder.error) throw new Error("unavailable");
  const own = ((byWaybill.data ?? []) as { parcel_ref: string }[]).find(one => one.parcel_ref === pushed.order || one.parcel_ref.startsWith(pushed.order + "/"));
  if (own) return own.parcel_ref;
  const now = (byOrder.data?.[0] as { waybill: string | null } | undefined)?.waybill;
  // The order was booked again with a new waybill. That the old one was cancelled says nothing of the parcel on its way.
  return now && now !== pushed.waybill && pushed.news.state === "cancelled" ? null : pushed.order;
}

/**
 * One push. False: refused, and every refusal looks the same. True: taken, whether or not there was anything in it to keep.
 * The body holds the buyer's order, so nothing of it is logged, and only what pushedParcel picks is stored.
 */
export async function takeNews(id: string, token: string | null, body: () => Promise<unknown>, now = new Date()): Promise<boolean> {
  if (!(process.env.THREADFLO_CONNECTION_AGENTS ?? "").trim() || !UUID.test(id) || !token || token.length > 1024) return false;
  const db = salesDatabase();
  const { data, error } = await db.from(TABLE).select("business_id,provider_account_id,token_hash").eq("id", id).eq("provider", "shiprocket").maybeSingle();
  if (error) throw new Error("unavailable");
  const row = data as { business_id: string; provider_account_id: string; token_hash: string } | null;
  // An unknown id is compared too, so that it takes as long as a wrong token.
  const right = same(hash(token), row?.token_hash ?? "0".repeat(64));
  if (!row || !right || !await shiprocketAgentOn(row.business_id, db)) return false;
  const given = obj(await body()), pushed = given && pushedParcel(given, now);
  if (!pushed) return true;
  const where = { business: row.business_id, account: row.provider_account_id }, ref = await parcelRef(db, where, pushed);
  if (ref) await recordParcels(db, { ...where, provider: "shiprocket", source: "push", parcels: [{ ref, ...pushed.news }], at: now });
  await db.from(TABLE).update({ last_news_at: now.toISOString() }).eq("id", id);
  return true;
}
