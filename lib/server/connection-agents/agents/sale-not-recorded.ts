/**
 * 3 · Sent, sale not recorded. Orders Shopify shows as sent for which staff have recorded no sale from the order.
 * It opens the sale on the screen that is already there. It never records one, never changes stock, and never guesses that
 * some other sale was for this order.
 */
import { count, daysBetween, money, shortDay, viewHref, type Line, type Row, type View } from "@/lib/connection-agents/lines";
import { orderGid } from "@/lib/threadflo/online-orders";
import type { AgentContext, AgentModule } from "../module";
import { orderHref } from "../parcels";
import { isSent, numberOf, ordersById, salesOf, sentAt, sentWithoutSale, type HeldOnline } from "../shopify-orders";

/** How many come first on Online orders. The rest are one tap away, so a shop's first day does not bury its own list. */
const FIRST = 10, MOST = 200;
export const recordHref = (id: string) => `/sales/orders/online/record?id=${id}`;
/** "Sent 29 Dec", or "Sent · ordered 27 Dec" when Shopify holds no tracking number that says the day. */
const sentWords = (order: HeldOnline, now: Date) => { const at = sentAt(order); return at ? `Sent ${shortDay(at, now)}` : `Sent · ordered ${shortDay(order.placed_at, now)}`; };
const moment = (order: HeldOnline) => Date.parse(sentAt(order) ?? order.placed_at);

/** The newest first, and only as far back as the shop asked. Where the day it was sent is not known, the day it was ordered counts. */
async function unrecorded(ctx: AgentContext): Promise<HeldOnline[]> {
  return (await sentWithoutSale(ctx)).filter(order => isSent(order) && daysBetween(new Date(moment(order)).toISOString(), ctx.now) <= ctx.settings.days).sort((a, b) => moment(b) - moment(a));
}
const row = (order: HeldOnline, now: Date): Row => ({ title: order.order_name, detail: `${sentWords(order, now)} · no sale recorded`, value: "Record", href: recordHref(numberOf(order)) });

export const agent: AgentModule = {
  async count(ctx) { const n = (await unrecorded(ctx)).length; return n ? `${n} to record` : null; },
  lines: {
    async online_orders(ctx, params) {
      if (params.get("view") !== "done") return [];
      const gids = (params.get("orders") || "").split(",").map(orderGid).filter((id): id is string => Boolean(id)).slice(0, MOST);
      const [waiting, shown] = await Promise.all([unrecorded(ctx), ordersById(ctx, gids)]), sent = shown.filter(isSent), sales = await salesOf(ctx, sent.map(order => order.external_order_id));
      const rows = waiting.slice(0, FIRST).map(order => row(order, ctx.now));
      if (waiting.length > FIRST) rows.push({ title: "See all", detail: `${waiting.length - FIRST} more`, href: viewHref("sale-not-recorded", "list") });
      const lines: Line[] = rows.length ? [{ kind: "group", view: "done", heading: `${waiting.length} with no sale recorded`, rows }] : [];
      return [...lines, ...sent.map(order => ({ kind: "flag" as const, order: numberOf(order), text: `${sentWords(order, ctx.now)} · ${sales.has(order.external_order_id) ? "sale recorded" : "no sale recorded"}` }))];
    },
    async online_order(ctx, params) {
      const id = params.get("id") || "", gid = orderGid(id), [order] = gid ? await ordersById(ctx, [gid]) : [];
      if (!order || !isSent(order)) return [];
      const sale = (await salesOf(ctx, [order.external_order_id])).get(order.external_order_id);
      if (sale) return [{ kind: "row", title: "Sale recorded", detail: shortDay(sale.at, ctx.now), href: `/sales?visit=${sale.visit}` }];
      return [{ kind: "notice", title: "No sale recorded", text: `${sentWords(order, ctx.now).replace(" · ", ", ")}. Until staff record the sale from here, Threadflo does not know it was sold. If it was already recorded in Sell, do not record it again.` },
        { kind: "action", label: "Record the sale", href: recordHref(id) }];
    },
  },
  views: {
    async list(ctx): Promise<View> {
      const waiting = await unrecorded(ctx);
      return { title: "Online orders", context: "Sent, no sale recorded", back: "/sales/orders/online?view=done", top: `Orders sent in the last ${count(ctx.settings.days, "day")}.`,
        sections: [{ heading: waiting.length ? `${waiting.length} with no sale recorded` : "Every sent order has its sale", rows: waiting.slice(0, MOST).map(order => row(order, ctx.now)) }],
        bottom: waiting.length > MOST ? `The newest ${MOST} are shown.` : undefined };
    },
  },
  async needs(ctx) {
    return (await unrecorded(ctx)).map(order => ({ order: numberOf(order), title: order.order_name, text: "Sent · no sale recorded", value: order.currency === "INR" ? money(Number(order.total)) : undefined, href: orderHref(numberOf(order)),
      what: ["sent order with no sale recorded", "sent orders with no sale recorded"], rank: 3 }));
  },
};
