/**
 * 5 · Why stock differs. On Stock differences, the likely reason under an item, when one fits. It changes neither count.
 * It works with "Sent, sale not recorded" on or off: both read the same record of which online order has a sale.
 */
import { likely, type Evidence } from "@/lib/connection-agents/stock-why";
import { shopItems, type Matched } from "@/lib/server/online-orders";
import { differencesOf } from "@/lib/server/shopify-stock";
import { pieceFits } from "@/lib/threadflo/shop-choice";
import type { AgentContext, AgentModule } from "../module";
import { sentPieces, sentWithoutSale } from "../shopify-orders";
import { manages } from "../state";

const MOST = 200, UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Pieces sold lately at the counter, by item, of the size and colour the shop sells online. Sales recorded from an online order are left out: Shopify knows of those. */
async function soldInShops(ctx: AgentContext, matched: Map<string, Matched>): Promise<Map<string, number>> {
  const since = new Date(ctx.now.getTime() - ctx.settings.days * 86_400_000).toISOString(), sold = new Map<string, number>();
  const { data, error } = await ctx.db.rpc("counter_sales_of", { p_business: ctx.actor.businessId, p_products: [...matched.keys()], p_since: since });
  for (const row of (error || !Array.isArray(data) ? [] : data) as { product: string; size: string | null; colour: string | null; pieces: number | string }[]) {
    const item = matched.get(row.product);
    if (item && pieceFits({ pieceSize: row.size, pieceColour: row.colour }, item, item.options) === "yes") sold.set(row.product, (sold.get(row.product) ?? 0) + Number(row.pieces));
  }
  return sold;
}
/** Pieces of each item sent on orders with no sale recorded, the newest order first. */
async function sentUnrecorded(ctx: AgentContext): Promise<Map<string, Evidence["sent"]>> {
  const orders = await sentWithoutSale(ctx), found = new Map<string, Evidence["sent"]>();
  if (!orders.length) return found;
  const { items } = await shopItems(ctx.db, ctx.actor, ctx.connected.get("shopify")!, orders.flatMap(order => order.lines.flatMap(line => line.variant ?? [])));
  for (const order of orders) {
    const pieces = new Map<string, number>();
    for (const line of order.lines) { const item = line.variant ? items.get(line.variant)?.item : null; if (item && sentPieces(line)) pieces.set(item, (pieces.get(item) ?? 0) + sentPieces(line)); }
    for (const [item, n] of pieces) found.set(item, [...(found.get(item) ?? []), { order: order.order_name, pieces: n }]);
  }
  return found;
}

export const agent: AgentModule = {
  lines: {
    async stock_differences(ctx, params) {
      // The screen itself is for an owner or admin only, and so is this.
      if (!manages(ctx.actor)) return [];
      const items = new Set((params.get("items") || "").split(",").filter(id => UUID.test(id)).slice(0, MOST));
      if (!items.size) return [];
      const { differences, matched } = await differencesOf(ctx.actor, items, ctx.entities);
      // Each is looked up only when some item could need it.
      const [sent, sold] = await Promise.all([differences.some(one => one.kind === "fewer") ? sentUnrecorded(ctx) : null, differences.some(one => one.threadflo > 0 && one.shopify > one.threadflo) ? soldInShops(ctx, matched) : null]);
      return differences.flatMap(one => { const text = likely(one, { sent: sent?.get(one.item) ?? [], sold: sold?.get(one.item) ?? 0 }); return text ? [{ kind: "reason" as const, item: one.item, text }] : []; });
    },
  },
};
