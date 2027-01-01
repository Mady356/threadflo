/**
 * 2 · Orders that can go today. For an online order still to send: can every item go from this shop now, does one wait for
 * a karigar, or is there no piece anywhere? While "Custom orders to make" (4) is on, an order with a custom line is to be made
 * first, whatever plain pieces are here. It holds no piece, promises no date and changes no order.
 */
import { findAll, lineWords, orderWords, speaksOf, type Elsewhere } from "@/lib/connection-agents/can-go";
import { presentWith } from "@/lib/server/online-orders";
import { orderGid, type OnlineOrder } from "@/lib/threadflo/online-orders";
import { elsewhere } from "../karigar-pieces";
import type { AgentContext, AgentModule } from "../module";
import { ordersById } from "../shopify-orders";
import { customOrders } from "../shopify-shop";

/** A screen shows 25 orders at a time and asks again with more. Nobody scrolls past this many. */
const MOST = 200;
async function read(ctx: AgentContext, numbers: string[]): Promise<{ orders: OnlineOrder[]; away: Map<string, Elsewhere>; custom: Set<string> }> {
  const gids = numbers.map(orderGid).filter((id): id is string => Boolean(id)).slice(0, MOST), rows = await ordersById(ctx, gids), none = { orders: [], away: new Map<string, Elsewhere>(), custom: new Set<string>() };
  if (!rows.length) return none;
  // When 4 cannot be read this fails and nothing is said: "Can go today" might not be true.
  const wanted = new Set(gids), custom = ctx.on.has("custom-orders") ? new Set((await customOrders(ctx)).filter(one => wanted.has(one.id)).flatMap(one => one.lines)) : none.custom;
  const { orders, matched, stock } = await presentWith(ctx.db, ctx.actor, ctx.entity, ctx.connected.get("shopify")!, rows, ctx.now), speaking = orders.filter(speaksOf);
  // Only items this shop has too few of are looked for anywhere else.
  const short = new Set(speaking.flatMap(order => [...findAll(order, new Map())].filter(([, found]) => found.spot !== "here" && found.spot !== "unsure").map(([item]) => item)));
  return { orders: speaking, away: await elsewhere(ctx, matched.filter(item => short.has(item.product)), stock), custom };
}

export const agent: AgentModule = {
  lines: {
    async online_orders(ctx, params) {
      if (params.get("view") !== "to_send") return [];
      const { orders, away, custom } = await read(ctx, (params.get("orders") || "").split(",").filter(Boolean));
      return orders.flatMap(order => { const text = orderWords(order, findAll(order, away), ctx.now, custom); return text ? [{ kind: "flag" as const, order: order.id, text }] : []; });
    },
    async online_order(ctx, params) {
      const { orders: [order], away, custom } = await read(ctx, [params.get("id") || ""]);
      if (!order) return [];
      const found = findAll(order, away);
      return order.lines.flatMap(line => { const text = lineWords(line, line.item ? found.get(line.item) : undefined, ctx.now, custom); return text ? [{ kind: "line_note" as const, line: line.id, text }] : []; });
    },
  },
};
