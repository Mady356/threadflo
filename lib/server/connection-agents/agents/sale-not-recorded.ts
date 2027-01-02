/**
 * 3 · Sent, sale not recorded. Orders Shopify shows as sent for which staff have recorded no sale from the order.
 * It opens the sale on the screen that is already there. It never records one, never changes stock, and never guesses that
 * some other sale was for this order. It asks for no sale while the courier says the parcel did not reach the buyer.
 */
import { count, daysBetween, money, shortDay, viewHref, type Line, type Row, type View } from "@/lib/connection-agents/lines";
import { urgency } from "@/lib/connection-agents/registry";
import { orderGid } from "@/lib/threadflo/online-orders";
import type { AgentContext, AgentModule } from "../module";
import { orderHref, parcelsOfOrders, type Parcel } from "../parcels";
import { isSent, numberOf, ordersById, salesOf, sentAt, sentWithoutSale, type HeldOnline } from "../shopify-orders";

/** How many are listed on Online orders. The rest are one tap away, so a shop's first day does not bury its own list. */
const FIRST = 10, MOST = 200;
export const recordHref = (id: string) => `/sales/orders/online/record?id=${id}`;
/** "Sent 29 Dec", or "Sent · ordered 27 Dec" when Shopify holds no tracking number that says the day. */
const sentWords = (order: HeldOnline, now: Date) => { const at = sentAt(order); return at ? `Sent ${shortDay(at, now)}` : `Sent · ordered ${shortDay(order.placed_at, now)}`; };
const moment = (order: HeldOnline) => Date.parse(sentAt(order) ?? order.placed_at);

/** What the courier says of a parcel that never stayed with the buyer: on the order, and in a row. */
const STOPPED: Partial<Record<Parcel["state"], [order: string, row: string]>> = { returning: ["is coming back", "coming back"], returned: ["came back", "came back"], lost: ["is lost", "lost"], damaged: ["is damaged", "damaged"], cancelled: ["was cancelled", "cancelled"] };
/**
 * The parcel that stopped, for each of these orders (by its long id) that did not reach the buyer: no sale is asked for. Not in it: an
 * order with no parcel known, or with another parcel that is on its way, arrived or not read yet, or with more tracking numbers at
 * Shopify than parcels known. It may have been sent again.
 */
async function stopped(ctx: AgentContext, orders: HeldOnline[]): Promise<Map<string, Parcel>> {
  const found = new Map<string, Parcel>();
  if (!ctx.connected.has("shiprocket") && !ctx.connected.has("delhivery")) return found;
  for (let at = 0; at < orders.length; at += 100) {
    const part = orders.slice(at, at + 100), parcels = await parcelsOfOrders(ctx, part.map(order => ({ id: numberOf(order), name: order.order_name })));
    for (const order of part) {
      const all = (parcels.get(numberOf(order)) ?? []).filter(one => ctx.connected.has(one.provider)), numbers = new Set((order.tracking ?? []).flatMap(one => (one as { number?: string | null } | null)?.number || []));
      if (all.length && all.every(one => STOPPED[one.state]) && numbers.size <= all.length) found.set(order.external_order_id, all.find(one => one.state !== "cancelled") ?? all[0]);
    }
  }
  return found;
}
/** The newest first, and only as far back as the shop asked. Where the day it was sent is not known, the day it was ordered counts. */
async function unrecorded(ctx: AgentContext): Promise<HeldOnline[]> {
  const waiting = (await sentWithoutSale(ctx)).filter(order => isSent(order) && daysBetween(new Date(moment(order)).toISOString(), ctx.now) <= ctx.settings.days).sort((a, b) => moment(b) - moment(a)), not = await stopped(ctx, waiting);
  return waiting.filter(order => !not.has(order.external_order_id));
}
const row = (order: HeldOnline, now: Date): Row => ({ title: order.order_name, detail: `${sentWords(order, now)} · no sale recorded`, value: "Record", href: recordHref(numberOf(order)) });

export const agent: AgentModule = {
  async count(ctx) { const n = (await unrecorded(ctx)).length; return n ? `${n} to record` : null; },
  lines: {
    async online_orders(ctx, params) {
      if (params.get("view") !== "done") return [];
      const gids = (params.get("orders") || "").split(",").map(orderGid).filter((id): id is string => Boolean(id)).slice(0, MOST);
      const [waiting, shown] = await Promise.all([unrecorded(ctx), ordersById(ctx, gids)]), sent = shown.filter(isSent), sales = await salesOf(ctx, sent.map(order => order.external_order_id)), not = await stopped(ctx, sent.filter(order => !sales.has(order.external_order_id)));
      const state = (order: HeldOnline) => { const parcel = not.get(order.external_order_id); return sales.has(order.external_order_id) ? "sale recorded" : parcel ? `${STOPPED[parcel.state]![1]}, says the courier` : "no sale recorded"; };
      // All of them: one that is in a more urgent group is taken out before the first few are shown.
      const lines: Line[] = waiting.length ? [{ kind: "group", view: "done", heading: "with no sale recorded", counted: true, first: FIRST, all: viewHref("sale-not-recorded", "list"), rows: waiting.map(order => ({ ...row(order, ctx.now), order: numberOf(order) })) }] : [];
      return [...lines, ...sent.map(order => ({ kind: "flag" as const, order: numberOf(order), text: `${sentWords(order, ctx.now)} · ${state(order)}` }))];
    },
    async online_order(ctx, params) {
      const id = params.get("id") || "", gid = orderGid(id), [order] = gid ? await ordersById(ctx, [gid]) : [];
      if (!order || !isSent(order)) return [];
      const sale = (await salesOf(ctx, [order.external_order_id])).get(order.external_order_id);
      if (sale) return [{ kind: "row", title: "Sale recorded", detail: shortDay(sale.at, ctx.now), href: `/sales?visit=${sale.visit}` }];
      const parcel = (await stopped(ctx, [order])).get(order.external_order_id);
      if (parcel) return [{ kind: "notice", title: "No sale to record", text: `The courier says this parcel ${STOPPED[parcel.state]![0]}, so there is no sale to record unless it is sent again.` }];
      // "Where it is" gives the day it was sent, when a courier told it.
      const told = (await ctx.says("orders-need-you")).some(line => line.kind === "values" && line.values.some(([label]) => label === "Sent" || label === "Booked"));
      return [{ kind: "notice", title: "No sale recorded", text: `${told ? "" : `${sentWords(order, ctx.now).replace(" · ", ", ")}. `}Until staff record the sale from here, Threadflo does not know it was sold. If it was already recorded in Sell, do not record it again.` },
        { kind: "action", label: "Record the sale", href: recordHref(id) }];
    },
  },
  views: {
    async list(ctx): Promise<View> {
      const waiting = await unrecorded(ctx);
      return { title: "Sent, sale not recorded", context: "Online orders", back: "/sales/orders/online?view=done", top: `Orders sent in the last ${count(ctx.settings.days, "day")}.`,
        sections: [{ heading: waiting.length ? `${waiting.length} with no sale recorded` : "Every sent order has its sale", rows: waiting.slice(0, MOST).map(order => row(order, ctx.now)) }],
        bottom: waiting.length > MOST ? `The newest ${MOST} are shown.` : undefined };
    },
  },
  async needs(ctx) {
    return (await unrecorded(ctx)).map(order => ({ order: numberOf(order), title: order.order_name, text: "Sent · no sale recorded", value: order.currency === "INR" ? money(Number(order.total)) : undefined, href: orderHref(numberOf(order)),
      what: ["sent order with no sale recorded", "sent orders with no sale recorded"], rank: urgency("sale-not-recorded") }));
  },
};
