import { AuthError } from "@/lib/server/auth";
import type { OperationalActor } from "@/lib/server/operational/authz";
import { salesDatabase } from "@/lib/server/sales-database";
import { shopOf } from "@/lib/server/online-orders";
import { storeReader } from "@/lib/integrations/providers/shopify";
import { ProviderError } from "@/lib/integrations/providers/store";
import { ordersPlaced, shopifyCommerceEnabled, type orderRow } from "@/lib/integrations/shopify/commerce-read";
import { checkDay, type DayPage, type HeldOrder } from "@/lib/threadflo/order-check";

const DAY_MS = 86_400_000, READ_MS = 100_000;
const unavailable = () => new AuthError("This day could not be checked. Try again.", 503);
/** The same mapping as record_channel_orders, so that what is compared is what would be stored. */
const held = (o: ReturnType<typeof orderRow>): HeldOrder => ({ external_order_id: o.id, order_name: o.name, placed_at: o.placedAt, source_updated_at: o.updatedAt, cancelled_at: o.cancelledAt, gone_at: null, is_test: o.isTest, financial_status: o.financialStatus,
  fulfilment_status: o.fulfilmentStatus, currency: o.currency, total: o.total, outstanding: o.outstanding, payment_methods: o.paymentMethods, lines: o.lines, lines_complete: o.linesComplete });
/** Midnight in India, where the shops are. Shopify gives an app the last 60 days, so the oldest day it can speak for whole is the 59th. */
export function dayOf(day: string, now: number) {
  const from = /^\d{4}-\d{2}-\d{2}$/.test(day) ? Date.parse(day + "T00:00:00+05:30") : NaN;
  if (Number.isNaN(from) || from > now || from < now - 60 * DAY_MS) throw new AuthError("Choose a day in the last 59 days.", 400);
  return { from: new Date(from), to: new Date(from + DAY_MS) };
}

/** Asks Shopify for one day's orders and compares them with Threadflo's. Reading only, on both sides: nothing is stored or corrected. */
export async function checkOrders(actor: OperationalActor, day: string, read = storeReader, now = Date.now()): Promise<DayPage> {
  if (!["owner", "admin"].includes(actor.role)) throw new AuthError("Only an owner or admin can check orders.", 403);
  if (!shopifyCommerceEnabled()) throw new AuthError("Not found", 404);
  const { from, to } = dayOf(day, now), db = salesDatabase(), { shop, account } = await shopOf(db, actor), page = { day, shop, checkedAt: new Date(now).toISOString() };
  if (shop.state !== "ready") return { ...page, complete: true, orders: [], same: 0, differ: 0 };
  const store = await read(actor.businessId);
  if (store.shop !== account) throw new ProviderError("This shop was changed while it was being checked. Try again.", "disconnected", 409);
  const theirs = await ordersPlaced(store.query, from, to, now + READ_MS), ours = new Map<string, HeldOrder>();
  // Threadflo's of that day, and any that Shopify now puts on that day while Threadflo has another. A thousand rows at a time is the most the database gives.
  const mine = () => db.from("channel_orders").select("*").eq("business_id", actor.businessId).eq("provider", "shopify").eq("provider_account_id", account);
  const keep = ({ data, error }: { data: unknown[] | null; error: unknown }) => { if (error || !data) throw unavailable(); for (const row of data as HeldOrder[]) ours.set(row.external_order_id, row); return data.length; };
  for (let start = 0; keep(await mine().gte("placed_at", from.toISOString()).lt("placed_at", to.toISOString()).order("external_order_id").range(start, start + 999)) === 1000; start += 1000);
  const elsewhere = theirs.orders.map(order => order.id).filter(id => !ours.has(id));
  for (let i = 0; i < elsewhere.length; i += 100) keep(await mine().in("external_order_id", elsewhere.slice(i, i + 100)));
  // Without the whole day from Shopify, one that did not come is not known to be missing there.
  const there = new Set(theirs.orders.map(order => order.id)), known = [...ours.values()].filter(row => theirs.complete || there.has(row.external_order_id));
  return { ...page, complete: theirs.complete, ...checkDay(known, theirs.orders.map(held), shop.updatedAt, new Date(now)) };
}
