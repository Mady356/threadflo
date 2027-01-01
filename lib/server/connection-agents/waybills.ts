/**
 * Where Delhivery's waybill numbers come from. Delhivery cannot list a shop's parcels, so Threadflo takes each number
 * from the sent order Shopify holds, or from staff, who type or scan it once. Nothing here calls Delhivery.
 */
import { AuthError } from "@/lib/server/auth";
import type { OperationalActor } from "@/lib/server/operational/authz";
import { salesDatabase } from "@/lib/server/sales-database";
import { allowedEntities } from "@/lib/server/sales-workspace";
import { ProviderError } from "@/lib/integrations/providers/store";
import { cleanWaybill } from "@/lib/integrations/providers/delhivery";
import { orderGid } from "@/lib/threadflo/online-orders";
import type { Db } from "./module";
import { ParcelsUnavailable, orderRefs, recordParcels } from "./parcels";
import { agentStates } from "./state";

export type Tracking = { number?: unknown; company?: unknown; at?: unknown }[];
/** Written by this courier, as far as Shopify knows: "Delhivery", "Delhivery Surface". */
const delhivery = (company: unknown) => typeof company === "string" && /delhivery/i.test(company);
/** The Delhivery waybill numbers among one order's tracking numbers. One that is not a waybill number is left out. */
export function delhiveryNumbers(tracking: unknown): string[] {
  const found = (Array.isArray(tracking) ? tracking as Tracking : []).filter(one => one && delhivery(one.company)).flatMap(one => { try { return [cleanWaybill(one.number)]; } catch { return []; } });
  return [...new Set(found)];
}
/** True when Shopify says another courier has this order, and not Delhivery. Its waybill is then not asked for. */
export const otherCourier = (tracking: unknown) => Array.isArray(tracking) && tracking.some(one => typeof one?.company === "string" && one.company.trim()) && !tracking.some(one => delhivery(one?.company));

export const chunks = <T,>(values: T[], size: number) => Array.from({ length: Math.ceil(values.length / size) }, (_, i) => values.slice(i * size, (i + 1) * size));
const PAGE = 1000, MOST = 5000, REACH_DAYS = 90;
/** Every Delhivery waybill number on a sent order of the last 90 days, with the order's own number. Newest order first. */
export async function shopifyWaybills(db: Db, business: string, account: string | undefined, now: Date): Promise<Map<string, string>> {
  const found = new Map<string, string>(), since = new Date(now.getTime() - REACH_DAYS * 86_400_000).toISOString();
  if (!account) return found;
  for (let from = 0; from < MOST; from += PAGE) {
    const { data, error } = await db.from("channel_orders").select("order_name,tracking").eq("business_id", business).eq("provider", "shopify").eq("provider_account_id", account)
      .neq("tracking", "[]").gte("placed_at", since).order("placed_at", { ascending: false }).range(from, from + PAGE - 1);
    if (error) throw new ParcelsUnavailable();
    const rows = (data ?? []) as { order_name: string; tracking: unknown }[];
    for (const row of rows) for (const number of delhiveryNumbers(row.tracking)) if (!found.has(number)) found.set(number, row.order_name);
    if (rows.length < PAGE) break;
  }
  return found;
}

export const SENT = ["FULFILLED", "PARTIALLY_FULFILLED"];
export type SentOrder = { id: string; name: string; tracking: unknown };
/** An online order that was sent, by the number in its Threadflo address. Null: not in Threadflo, not sent, or cancelled. */
export async function sentOrder(db: Db, business: string, account: string | undefined, id: string): Promise<SentOrder | null> {
  const gid = orderGid(id);
  if (!gid || !account) return null;
  const { data, error } = await db.from("channel_orders").select("order_name,fulfilment_status,cancelled_at,tracking").eq("business_id", business).eq("provider", "shopify").eq("provider_account_id", account).eq("external_order_id", gid).maybeSingle();
  if (error) throw new ParcelsUnavailable();
  const row = data as { order_name: string; fulfilment_status: string; cancelled_at: string | null; tracking: unknown } | null;
  return row && !row.cancelled_at && SENT.includes(row.fulfilment_status) ? { id, name: row.order_name, tracking: row.tracking } : null;
}

type Stores = (actor: OperationalActor) => Promise<string[]>;
/** The order a person may add a waybill to. Anyone who may see the order may; nobody can while "Follow parcels" is off. */
async function open(actor: OperationalActor, entity: string, id: string, stores: Stores) {
  const db = salesDatabase(), { states, connected } = await agentStates(actor, db), account = connected.get("delhivery");
  if (!account || !states.some(state => state.info.key === "follow-parcels" && state.on)) throw new AuthError("Not found.", 404);
  if (!(await stores(actor)).includes(entity)) throw new AuthError("Store not authorised.", 403);
  const order = await sentOrder(db, actor.businessId, connected.get("shopify"), id).catch(() => { throw unavailable(); });
  if (!order) throw new AuthError("This online order is not in Threadflo, or it was not sent.", 404);
  return { db, account, order };
}
const unavailable = () => new AuthError("This could not be saved or opened. Try again.", 503);
export async function waybillPage(actor: OperationalActor, entity: string, id: string, stores: Stores = allowedEntities) {
  return { order: (await open(actor, entity, id, stores)).order.name };
}
/** Keeps the number staff typed or scanned, joined to the order. It says nothing yet of where the parcel is, and Delhivery is not asked here. */
export async function addWaybill(actor: OperationalActor, entity: string, id: string, given: unknown, stores: Stores = allowedEntities, now = new Date()) {
  const { db, account, order } = await open(actor, entity, id, stores);
  let waybill: string;
  try { waybill = cleanWaybill(given); } catch (error) { throw new AuthError(error instanceof ProviderError ? error.message + "." : "Enter the waybill number.", 400); }
  const { data, error } = await db.from("courier_parcels").select("order_ref").eq("business_id", actor.businessId).eq("waybill", waybill);
  if (error) throw unavailable();
  const taken = ((data ?? []) as { order_ref: string | null }[]).find(row => row.order_ref && !orderRefs(order).includes(row.order_ref));
  if (taken) throw new AuthError(`This waybill is already on order ${taken.order_ref}. Check the number.`, 409);
  await recordParcels(db, { business: actor.businessId, provider: "delhivery", account, source: "scan", at: now, parcels: [{ ref: waybill, waybill, courier: "Delhivery", orderRef: order.name, state: "unknown" }] }).catch(() => { throw unavailable(); });
  return { ok: true as const };
}
