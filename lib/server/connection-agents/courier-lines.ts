/**
 * What the courier agents (10 to 16, and 26) share: reading the stored parcels whole, and the words for one.
 * Reading only, and only from Threadflo's own store. No courier is ever called from here.
 */
import { shortDay } from "@/lib/connection-agents/lines";
import { dayTime, orderGid, orderMoney, updatedTime, type StoredOrder } from "@/lib/threadflo/online-orders";
import { gatewayLines, GatewayUnavailable } from "./gateway";
import type { AgentContext, Need } from "./module";
import { salesOf } from "./shopify-orders";
import { orderHref, ordersOfParcels, parcelsOfOrders, ParcelsUnavailable, readTo, type Courier, type Parcel, type ParcelOrder, type ParcelState } from "./parcels";

const DAY = 86_400_000, PAGE = 1000, PAGES = 10;
/** A reading reaches back about 30 days, so a parcel nobody has asked about for longer may be anywhere by now. */
export const NEWS_DAYS = 30;
/** The front page of each courier's own panel: the addresses the connection screens already open. No page inside is guessed. */
const PANELS: Record<Courier, string> = { shiprocket: "https://app.shiprocket.in", delhivery: "https://one.delhivery.com" };
export const panel = (courier: Courier) => PANELS[courier];
/** Threadflo's own returns screen, where staff check each piece in. */
export const RETURNS = "/sales/sales-returns";
export const SENT = "/sales/orders/online?view=done";

const COLUMNS = "provider,parcel_ref,waybill,courier,order_ref,cash_on_delivery,collect,state,state_words,state_at,booked_at,picked_up_at,delivered_at,return_started_at,returned_at,last_scan_at,tries," +
  "failure_reason,risk,charged_grams,entered_grams,freight,cash_fee,return_freight,payout_state,payout_at,payout_reference,payout_amount,source,observed_at";
type Raw = Record<string, unknown>;
const number = (value: unknown) => value === null || value === undefined ? null : Number(value);
const parcel = (row: Raw) => ({ ...row, ...Object.fromEntries(["collect", "freight", "cash_fee", "return_freight", "payout_amount"].map(key => [key, number(row[key])])) }) as Parcel;

type Answer = PromiseLike<{ data: unknown; error: unknown }>;
/** Every row, a thousand at a time: the most one answer gives. */
async function whole(page: (from: number, to: number) => Answer): Promise<Raw[]> {
  const rows: Raw[] = [];
  for (let at = 0; at < PAGES; at++) {
    const { data, error } = await page(at * PAGE, (at + 1) * PAGE - 1);
    if (error) throw new ParcelsUnavailable();
    rows.push(...((data ?? []) as Raw[]));
    if (((data ?? []) as Raw[]).length < PAGE) return rows;
  }
  // A sum or a list of part of the parcels would look like all of them.
  throw new ParcelsUnavailable();
}
export type ParcelWish = { couriers?: Courier[]; states?: ParcelState[]; equals?: Record<string, string>; between?: { column: "booked_at" | "picked_up_at"; from: string; to: string }; empty?: string };
/**
 * Every stored parcel that fits, of the couriers connected now. parcelsIn gives the newest few hundred, which is not enough
 * here: the parcel that has not moved for longest, or the oldest unpaid one, is the last it would give.
 */
export async function allParcels(ctx: AgentContext, wish: ParcelWish): Promise<Parcel[]> {
  const couriers = (wish.couriers ?? ["shiprocket", "delhivery"]).filter(one => ctx.connected.has(one));
  const parts = await Promise.all(couriers.map(courier => whole((from, to) => {
    let query = ctx.db.from("courier_parcels").select(COLUMNS).eq("business_id", ctx.actor.businessId).eq("provider", courier).eq("provider_account_id", ctx.connected.get(courier)!);
    if (wish.states) query = query.in("state", wish.states);
    for (const [column, value] of Object.entries(wish.equals ?? {})) query = query.eq(column, value);
    if (wish.between) query = query.gte(wish.between.column, wish.between.from).lt(wish.between.column, wish.between.to);
    if (wish.empty) query = query.is(wish.empty, null);
    return query.order("parcel_ref").range(from, to);
  })));
  return parts.flat().map(parcel);
}

/** A parcel, and up to when its courier's whole list of changes was last gone through (readTo). */
export type Known = Parcel & { known_to?: string | null };
/**
 * The reader saves only orders that changed, so a parcel that stopped moving keeps an old observed_at. Its days are counted up to
 * the courier's last whole read instead. When that cannot be looked up they are counted to observed_at: it can hide a line, never add one.
 */
export async function withLastRead(ctx: AgentContext, parcels: Parcel[]): Promise<Known[]> {
  if (!parcels.length) return parcels;
  const { data, error } = await ctx.db.from("provider_connections").select("provider,last_read_at,last_read_summary").eq("business_id", ctx.actor.businessId).in("provider", [...new Set(parcels.map(one => one.provider))]);
  const to = new Map((error ? [] : (data ?? []) as { provider: string; last_read_at: string | null; last_read_summary: unknown }[]).map(row => [row.provider, readTo(row)]));
  return parcels.map(one => ({ ...one, known_to: to.get(one.provider) ?? null }));
}

/** The online order of each parcel, asked for a few at a time so that no address grows too long. */
export async function ordersFor(ctx: AgentContext, parcels: Pick<Parcel, "order_ref">[]): Promise<Map<string, ParcelOrder>> {
  const refs = [...new Set(parcels.map(one => one.order_ref?.trim()).filter((ref): ref is string => Boolean(ref)))], parts: Promise<Map<string, ParcelOrder>>[] = [];
  for (let at = 0; at < refs.length; at += 100) parts.push(ordersOfParcels(ctx, refs.slice(at, at + 100).map(order_ref => ({ order_ref }))));
  return new Map((await Promise.all(parts)).flatMap(found => [...found]));
}
export const orderOf = (orders: Map<string, ParcelOrder>, one: Pick<Parcel, "order_ref">) => orders.get(one.order_ref?.trim() ?? "") ?? null;

/**
 * For each of these online orders (by the number in a Threadflo address) whose sale staff recorded from the order: "yes" when every
 * piece of that sale was taken back on Threadflo's returns screen, "no" when none was, "part" in between. An order with no entry
 * has no sale tied to it, so nothing can be said.
 */
export async function checkedIn(ctx: AgentContext, numbers: string[]): Promise<Map<string, "yes" | "no" | "part">> {
  const found = new Map<string, "yes" | "no" | "part">(), gids = new Map(numbers.flatMap(id => { const gid = orderGid(id); return gid ? [[gid, id] as const] : []; }));
  const sales = [...(await salesOf(ctx, [...gids.keys()])).values()];
  for (let at = 0; at < sales.length; at += 100) {
    const part = sales.slice(at, at + 100), lines = await whole((from, to) => ctx.db.from("sales_visit_lines").select("id,visit_id,quantity,returned").in("visit_id", part.map(sale => sale.visit)).order("id").range(from, to));
    for (const sale of part) {
      const own = lines.filter(line => line.visit_id === sale.visit);
      if (own.length) found.set(gids.get(sale.order)!, own.every(line => Number(line.returned) >= Number(line.quantity)) ? "yes" : own.some(line => Number(line.returned) > 0) ? "part" : "no");
    }
  }
  return found;
}

/** "#1042", or as the courier wrote it when Threadflo has not read that order, or the end of the waybill number. */
export const parcelTitle = (one: Pick<Parcel, "order_ref" | "waybill">, order: { name: string } | null) =>
  order?.name ?? (one.order_ref?.trim() || (one.waybill ? `Waybill ending ${one.waybill.slice(-4)}` : "Order number not given"));
export const orderValue = (order: ParcelOrder | null) => order ? orderMoney(order.total, order.currency) : undefined;
export const parcelNeed = (one: Parcel, order: ParcelOrder | null, text: string, what: Need["what"], rank: number, value = orderValue(order)): Need =>
  ({ order: order?.id ?? null, title: parcelTitle(one, order), text, value, href: order ? orderHref(order.id) : undefined, what, rank });

const india = (date: Date) => Date.parse(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(date));
const lastKnown = (one: { observed_at: string; known_to?: string | null }) => Math.max(Date.parse(one.observed_at), Date.parse(one.known_to ?? "") || 0);
/** Whole India days from a moment to when the courier was last asked, never beyond now. What has happened since is not known, so it is not counted. */
export const daysKnown = (from: string, one: Pick<Known, "observed_at" | "known_to">, now: Date) => Math.round((india(new Date(Math.min(lastKnown(one), now.getTime()))) - india(new Date(from))) / DAY);
export const daysAgo = (from: string, now: Date) => Math.round((india(now) - india(new Date(from))) / DAY);
/** By the parcel's own reading: after a gap longer than a reading reaches back, what happened to it in between was never told. */
export const stillNews = (one: Pick<Parcel, "observed_at">, now: Date) => daysAgo(one.observed_at, now) <= NEWS_DAYS;
/** "today at 11:05 am", "yesterday at 4:10 pm", "on 24 Dec at 4:10 pm". */
export const when = (iso: string, now: Date) => {
  const [day, time] = dayTime(iso, now).split(", ");
  return `${/^(Today|Yesterday)$/.test(day) ? day.toLowerCase() : "on " + shortDay(iso, now)}${time ? " at " + time : ""}`;
};
/** "Shiprocket · updated 4:10 pm", from the newest thing read. */
export const readContext = (rows: { observed_at: string; known_to?: string | null }[], now: Date) => {
  const newest = rows.reduce((last, row) => Math.max(last, lastKnown(row)), 0);
  return newest ? `Shiprocket · updated ${updatedTime(new Date(Math.min(newest, now.getTime())).toISOString(), now)}` : "Shiprocket";
};
/**
 * The courier's reason, as it gave it. The reader has already taken out anything a customer could be known by; a run of
 * six digits or an e-mail address is taken out here as well, so that none can reach a screen.
 */
export const reason = (one: Pick<Parcel, "failure_reason">) =>
  (one.failure_reason ?? "").replace(/\S+@\S+/g, "").replace(/\+?\d(?:[\s-]?\d){5,}/g, "").replace(/\s+/g, " ").trim().replace(/[\s:,·-]+$/, "") || null;

export type OrderLines = Pick<StoredOrder, "external_order_id" | "order_name" | "lines" | "lines_complete">;
/** What is on every online order Threadflo holds. */
export async function allOrderLines(ctx: AgentContext): Promise<OrderLines[]> {
  const account = ctx.connected.get("shopify");
  return account ? await whole((from, to) => ctx.db.from("channel_orders").select("external_order_id,order_name,lines,lines_complete").eq("business_id", ctx.actor.businessId).eq("provider", "shopify")
    .eq("provider_account_id", account).order("external_order_id").range(from, to)) as unknown as OrderLines[] : [];
}
/** One online order, whole, by the number in a Threadflo address. */
export async function storedOrder(ctx: AgentContext, id: string): Promise<StoredOrder | null> {
  const gid = orderGid(id), account = ctx.connected.get("shopify");
  if (!gid || !account) return null;
  const { data, error } = await ctx.db.from("channel_orders").select("*").eq("business_id", ctx.actor.businessId).eq("provider", "shopify").eq("provider_account_id", account).eq("external_order_id", gid).maybeSingle();
  return error || !data ? null : data as StoredOrder;
}

/** The stored parcels of the order a screen is showing, newest news first, and only of couriers connected now. */
export async function parcelsOnOrder(ctx: AgentContext, params: URLSearchParams): Promise<{ order: StoredOrder; parcels: Parcel[] } | null> {
  const id = params.get("id") || "", order = await storedOrder(ctx, id);
  if (!order) return null;
  const parcels = (await parcelsOfOrders(ctx, [{ id, name: order.order_name }])).get(id) ?? [];
  return { order, parcels: parcels.filter(one => ctx.connected.has(one.provider)) };
}

/**
 * What the gateway took for the payments of these days. Null: not connected, or no payment. It fails when there are too many
 * to be sure of them all: a part would look like the whole.
 * Razorpay's fee already holds its GST ("Fee (including GST) charged by Razorpay", razorpay.com/docs/api/payments/entity),
 * and a settlement line pays out the amount less the fee alone, so the tax beside it is not added again.
 */
export async function paymentFees(ctx: AgentContext, from: string, to: string): Promise<{ fees: number; payments: number; unknown: number } | null> {
  if (!ctx.connected.has("razorpay")) return null;
  const lines = await gatewayLines(ctx, "payment", { since: from, limit: PAGE });
  if (lines.length >= PAGE) throw new GatewayUnavailable();
  const taken = lines.filter(line => Date.parse(line.happened_at) < Date.parse(to) && !/^(created|authorized|failed)$/i.test(line.state));
  return taken.length ? { fees: taken.reduce((sum, line) => sum + (line.fee ?? 0), 0), payments: taken.length, unknown: taken.filter(line => line.fee === null).length } : null;
}
