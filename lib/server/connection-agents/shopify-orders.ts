/**
 * Online orders as agents 2, 3 and 5 need them, and the one answer to "has a sale been recorded for this order?".
 * Only a sale staff confirmed from the order counts (online_order_sales). Nothing is ever matched by guessing.
 * Reads the store only. Nothing here calls Shopify, records a sale or changes stock.
 */
import { orderNumber, type StoredLine, type StoredOrder } from "@/lib/threadflo/online-orders";
import type { AgentContext } from "./module";

const COLUMNS = "external_order_id,order_name,placed_at,cancelled_at,gone_at,is_test,financial_status,fulfilment_status,currency,total,outstanding,payment_methods,lines,lines_complete,tracking";
type Tracking = { at?: string | null }[];
export type HeldOnline = StoredOrder & { tracking?: Tracking | null };
export class OrdersUnavailable extends Error { constructor() { super("Online orders could not be read."); } }

const DAY = 86_400_000, PAGE = 1000, PAGES = 5;
const chunks = <T,>(values: T[], size = 100) => Array.from({ length: Math.ceil(values.length / size) }, (_, i) => values.slice(i * size, (i + 1) * size));
const shopOrders = (ctx: AgentContext) => ctx.db.from("channel_orders").select(COLUMNS).eq("business_id", ctx.actor.businessId).eq("provider", "shopify").eq("provider_account_id", ctx.connected.get("shopify") ?? "");

/** These orders, by Shopify's long id. */
export async function ordersById(ctx: AgentContext, ids: string[]): Promise<HeldOnline[]> {
  if (!ctx.connected.get("shopify") || !ids.length) return [];
  const parts = await Promise.all(chunks([...new Set(ids)]).map(part => shopOrders(ctx).in("external_order_id", part)));
  if (parts.some(part => part.error)) throw new OrdersUnavailable();
  return parts.flatMap(part => (part.data ?? []) as unknown as HeldOnline[]);
}

/**
 * Orders from the last 60 days, which is as far as Shopify shares them, that Shopify shows as sent, whole or in part.
 * Not the cancelled ones, not test orders, and not an order with nothing left on it.
 */
export async function sentOrders(ctx: AgentContext): Promise<HeldOnline[]> {
  if (!ctx.connected.get("shopify")) return [];
  const since = new Date(ctx.now.getTime() - 60 * DAY).toISOString(), found: HeldOnline[] = [];
  for (let page = 0; page < PAGES; page += 1) {
    const { data, error } = await shopOrders(ctx).in("fulfilment_status", ["FULFILLED", "PARTIALLY_FULFILLED"]).is("cancelled_at", null).eq("is_test", false).gte("placed_at", since)
      .order("placed_at", { ascending: false }).order("external_order_id").range(page * PAGE, (page + 1) * PAGE - 1);
    if (error) throw new OrdersUnavailable();
    found.push(...(data ?? []) as unknown as HeldOnline[]);
    if ((data ?? []).length < PAGE) break;
  }
  return found.filter(order => order.lines.some(line => line.quantity > 0));
}

/** All of it was sent. `sentOrders` also holds orders sent in part, whose sale is recorded when the rest has gone. */
export const isSent = (order: HeldOnline) => order.fulfilment_status === "FULFILLED" && !order.cancelled_at && !order.is_test && order.lines.some(line => line.quantity > 0);
/** When it was sent: the first of its tracking numbers Shopify holds. Null when Shopify gave none: the day is then not known. */
export function sentAt(order: HeldOnline): string | null {
  const times = (order.tracking ?? []).map(one => one?.at ?? "").filter(at => !Number.isNaN(Date.parse(at))).sort((a, b) => Date.parse(a) - Date.parse(b));
  return times[0] ?? null;
}
/** Pieces of a line that have left. */
export const sentPieces = (line: StoredLine) => Math.max(line.quantity - Math.max(line.toSend, 0), 0);
export const numberOf = (order: Pick<StoredOrder, "external_order_id">) => orderNumber(order.external_order_id) ?? "";

export type OrderSale = { order: string; visit: string; at: string };
/** The sale recorded for each of these orders, by Shopify's long id. An order with no entry has none that Threadflo knows of. */
export async function salesOf(ctx: AgentContext, ids: string[]): Promise<Map<string, OrderSale>> {
  const account = ctx.connected.get("shopify"), found = new Map<string, OrderSale>();
  if (!account || !ids.length) return found;
  const parts = await Promise.all(chunks([...new Set(ids)]).map(part => ctx.db.from("online_order_sales").select("external_order_id,visit_id,recorded_at").eq("business_id", ctx.actor.businessId).eq("provider", "shopify")
    .eq("provider_account_id", account).in("external_order_id", part)));
  // Not being able to look is not the same as finding none. The caller then says nothing.
  if (parts.some(part => part.error)) throw new OrdersUnavailable();
  for (const row of parts.flatMap(part => (part.data ?? []) as { external_order_id: string; visit_id: string; recorded_at: string }[])) found.set(row.external_order_id, { order: row.external_order_id, visit: row.visit_id, at: row.recorded_at });
  return found;
}
/** Orders with pieces sent and no sale recorded, newest first. */
export async function sentWithoutSale(ctx: AgentContext): Promise<HeldOnline[]> {
  const sent = await sentOrders(ctx), sales = await salesOf(ctx, sent.map(order => order.external_order_id));
  return sent.filter(order => !sales.has(order.external_order_id));
}
