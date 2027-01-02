/**
 * Parcels as the couriers report them (courier_parcels), and how a parcel is joined to an online order.
 * Reading only. "Delivered", "came back" and every date here are the courier's word, and are shown as such.
 */
import { orderGid, orderNumber } from "@/lib/threadflo/online-orders";
import type { AgentContext } from "./module";

export const PARCEL_STATES = ["booked", "picked_up", "moving", "out_for_delivery", "delivered", "failed", "returning", "returned", "lost", "damaged", "cancelled", "unknown"] as const;
export type ParcelState = (typeof PARCEL_STATES)[number];
export type Courier = "shiprocket" | "delhivery";
export type Parcel = {
  provider: Courier; parcel_ref: string; waybill: string | null; courier: string | null; order_ref: string | null; cash_on_delivery: boolean | null; collect: number | null;
  state: ParcelState; state_words: string | null; state_at: string | null; booked_at: string | null; picked_up_at: string | null; delivered_at: string | null;
  return_started_at: string | null; returned_at: string | null; last_scan_at: string | null; tries: number | null; failure_reason: string | null; risk: string | null;
  charged_grams: number | null; entered_grams: number | null; freight: number | null; cash_fee: number | null; return_freight: number | null;
  payout_state: "paid" | "due" | null; payout_at: string | null; payout_reference: string | null; payout_amount: number | null; source: string; observed_at: string;
};
/** One parcel as a reader hands it to record_courier_parcels. Leave out what is not known: nothing known is replaced by nothing. */
export type ParcelNews = { ref: string; waybill?: string; courier?: string; orderRef?: string; cashOnDelivery?: boolean; collect?: number; state?: ParcelState; stateWords?: string; stateAt?: string;
  bookedAt?: string; pickedUpAt?: string; deliveredAt?: string; returnStartedAt?: string; returnedAt?: string; lastScanAt?: string; tries?: number; failureReason?: string; risk?: string;
  chargedGrams?: number; enteredGrams?: number; freight?: number; cashFee?: number; returnFreight?: number; payoutState?: "paid" | "due"; payoutAt?: string; payoutReference?: string; payoutAmount?: number };

const COLUMNS = "provider,parcel_ref,waybill,courier,order_ref,cash_on_delivery,collect,state,state_words,state_at,booked_at,picked_up_at,delivered_at,return_started_at,returned_at,last_scan_at,tries," +
  "failure_reason,risk,charged_grams,entered_grams,freight,cash_fee,return_freight,payout_state,payout_at,payout_reference,payout_amount,source,observed_at";
const MONEY = ["collect", "freight", "cash_fee", "return_freight", "payout_amount"] as const;
const parcel = (row: Record<string, unknown>): Parcel => {
  const out = { ...row } as Record<string, unknown>;
  for (const key of MONEY) out[key] = row[key] === null || row[key] === undefined ? null : Number(row[key]);
  return out as Parcel;
};
export class ParcelsUnavailable extends Error { constructor() { super("Parcels could not be read."); } }

/**
 * Every way one order's number may be written at a courier or a gateway: "#1042", "1042", or Shopify's own long number.
 * Which of these a provider uses is not known until a real account is read, so all three are looked for.
 */
export const orderRefs = (order: { id: string; name: string }) => [...new Set([order.name, order.name.replace(/^#/, ""), order.id].map(value => value.trim()).filter(Boolean))];

export type OrderKey = { id: string; name: string };
/** The parcels of these online orders, newest news first, by the order's own number (the one in a Threadflo address). */
export async function parcelsOfOrders(ctx: AgentContext, orders: OrderKey[]): Promise<Map<string, Parcel[]>> {
  const found = new Map<string, Parcel[]>(), owner = new Map<string, string>();
  for (const order of orders) for (const ref of orderRefs(order)) owner.set(ref, order.id);
  if (!owner.size) return found;
  const { data, error } = await ctx.db.from("courier_parcels").select(COLUMNS).eq("business_id", ctx.actor.businessId).in("order_ref", [...owner.keys()]).order("observed_at", { ascending: false }).limit(1000);
  if (error) throw new ParcelsUnavailable();
  for (const row of (data ?? []) as unknown as Record<string, unknown>[]) {
    const one = parcel(row), id = owner.get(one.order_ref ?? "");
    if (id) found.set(id, [...(found.get(id) ?? []), one]);
  }
  return found;
}

/** Parcels in these states, the ones that changed most recently first. */
export async function parcelsIn(ctx: AgentContext, states: ParcelState[], limit = 200): Promise<Parcel[]> {
  const { data, error } = await ctx.db.from("courier_parcels").select(COLUMNS).eq("business_id", ctx.actor.businessId).in("state", states).order("state_at", { ascending: false }).limit(Math.min(limit, 1000));
  if (error) throw new ParcelsUnavailable();
  return ((data ?? []) as unknown as Record<string, unknown>[]).map(parcel);
}

export type ParcelOrder = { id: string; name: string; total: number; currency: string; cashOnDelivery: boolean };
/**
 * The online order each parcel belongs to, keyed by the parcel's own order_ref as written. A parcel whose order Threadflo
 * has not read (an order from another channel, or older than Shopify shares) has no entry: it is not guessed.
 */
export async function ordersOfParcels(ctx: AgentContext, parcels: Pick<Parcel, "order_ref">[]): Promise<Map<string, ParcelOrder>> {
  const found = new Map<string, ParcelOrder>(), account = ctx.connected.get("shopify");
  const refs = [...new Set(parcels.map(one => (one.order_ref ?? "").trim()).filter(Boolean))];
  if (!account || !refs.length) return found;
  const names = [...new Set(refs.flatMap(ref => [ref, ref.startsWith("#") ? ref.slice(1) : "#" + ref]))], ids = refs.map(orderGid).filter((id): id is string => Boolean(id));
  const base = () => ctx.db.from("channel_orders").select("external_order_id,order_name,total,currency,payment_methods,outstanding").eq("business_id", ctx.actor.businessId).eq("provider", "shopify").eq("provider_account_id", account);
  const [byName, byId] = await Promise.all([base().in("order_name", names).limit(1000), ids.length ? base().in("external_order_id", ids).limit(1000) : Promise.resolve({ data: [], error: null })]);
  if (byName.error || byId.error) throw new ParcelsUnavailable();
  for (const row of [...(byName.data ?? []), ...(byId.data ?? [])] as { external_order_id: string; order_name: string; total: string | number; currency: string; payment_methods: string[]; outstanding: string | number }[]) {
    const id = orderNumber(row.external_order_id);
    if (!id) continue;
    const order = { id, name: row.order_name, total: Number(row.total), currency: row.currency, cashOnDelivery: Number(row.outstanding) > 0 && row.payment_methods.some(method => /cash|cod/i.test(method)) };
    for (const ref of orderRefs(order)) if (refs.includes(ref) && !found.has(ref)) found.set(ref, order);
  }
  return found;
}

/**
 * Up to when a courier's whole list of changed orders was gone through, from its connection's row. A parcel that list did not
 * bring had not changed by then. Null: no reader has gone through one. Signing in and the plain "Read again now" also move
 * last_read_at, without asking about parcels, so a reader says so itself: last_read_summary.parcels.upTo. The earlier of the two counts.
 */
export function readTo(row: { last_read_at: string | null; last_read_summary: unknown }): string | null {
  const upTo = (row.last_read_summary as { parcels?: { upTo?: unknown } } | null)?.parcels?.upTo, both = [upTo, row.last_read_at].map(at => typeof at === "string" ? Date.parse(at) : NaN);
  return both.some(Number.isNaN) ? null : new Date(Math.min(...both)).toISOString();
}

/** Hands parcels to the store. `account` must be the connection the news came from; a save after a disconnect is refused. */
export async function recordParcels(db: AgentContext["db"], input: { business: string; provider: Courier; account: string; source: "read" | "push" | "scan" | "file"; parcels: ParcelNews[]; at?: Date }) {
  if (!input.parcels.length) return 0;
  const { data, error } = await db.rpc("record_courier_parcels", { p_business: input.business, p_provider: input.provider, p_account: input.account, p_observed_at: (input.at ?? new Date()).toISOString(), p_source: input.source, p_parcels: input.parcels });
  if (error) throw new ParcelsUnavailable();
  return Number(data ?? 0);
}

/** Which parcel a block on an order's page speaks of (`parcel.of` in lines.ts). */
export const parcelKey = (one: Pick<Parcel, "provider" | "parcel_ref">) => `${one.provider}:${one.parcel_ref}`;
const NAMES: Record<Courier, string> = { shiprocket: "Shiprocket", delhivery: "Delhivery" };
/** Who is carrying it, in the words a shop uses: the courier's own name where Shiprocket gives one. */
export const carrier = (one: Pick<Parcel, "provider" | "courier">) => one.courier && one.courier.toLowerCase() !== one.provider ? `${one.courier}, through ${NAMES[one.provider]}` : NAMES[one.provider];
export const providerName = (provider: Courier) => NAMES[provider];
/** The order's page in Threadflo. */
export const orderHref = (id: string) => `/sales/orders/online/order?id=${id}`;
