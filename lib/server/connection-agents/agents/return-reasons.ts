/**
 * 8 · Why pieces come back. The reasons chosen for customers' returns in Shopify, beside the counter's own on an item's Returns page, and all of
 * them on a page of its own. Only returns the shop accepted. A parcel the courier brought back was never a customer's return, and is not here.
 * Shopify lets an app read returns only with a permission Threadflo does not ask for yet. Without it nothing is read, and its own page says so.
 */
import { AuthError } from "@/lib/server/auth";
import { count, type Row, type View } from "@/lib/connection-agents/lines";
import { classifyReason } from "@/lib/intelligence/returns-insight/taxonomy";
import { optionText } from "@/lib/integrations/shopify/reason-text";
import type { AgentContext, AgentModule } from "../module";
import { askShop, shopOfContext } from "../shopify-shop";
import { RETURNS_PERMISSION } from "../shopify-wanted";

type Returned = { order: string; reason: string; name: string; quantity: number; at: string; product: string | null; title: string | null; options: Record<string, string> };
/** As far back as the counter's own reasons go (lib/app-checks/item-returns.ts). */
const DAYS = 180, SHOWN = 100;
/** A reason in the shop's words. Sizes are grouped as the returns engine groups them; every other reason keeps the name Shopify gives it. */
export function reasonWords(code: string, name: string): string {
  const { clusters } = classifyReason(code, `${code.replace(/[-_]+/g, " ")} ${name}`);
  if (clusters.length === 1 && clusters[0] === "size_runs_small") return "Too small";
  if (clusters.length === 1 && clusters[0] === "size_runs_large") return "Too big";
  const plain: Record<string, string> = { UNKNOWN: "No reason chosen", OTHER: "Another reason", UNWANTED: "Changed their mind", COLOR: "Colour" };
  return plain[code.toUpperCase()] ?? name;
}
/** "order #1012", "orders #1012 and #1020", "orders #1, #2, #3 and 4 more". */
export function ordersWords(names: string[]) {
  const all = [...new Set(names)], shown = all.slice(0, 3), rest = all.length - shown.length;
  return `${all.length === 1 ? "order" : "orders"} ${rest ? `${shown.join(", ")} and ${rest} more` : shown.length > 1 ? `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)}` : shown[0]}`;
}
export type Group = { reason: string; product: string | null; title: string; choice: string; pieces: number; orders: string[] };
export function grouped(rows: Returned[]): Group[] {
  const groups = new Map<string, Group>();
  for (const row of rows) {
    const reason = reasonWords(row.reason, row.name), choice = optionText(row.options), title = row.title || "Item", key = JSON.stringify([reason, row.product, title, choice]);
    const group = groups.get(key) ?? { reason, product: row.product, title, choice, pieces: 0, orders: [] };
    group.pieces += row.quantity; group.orders.push(row.order);
    groups.set(key, group);
  }
  return [...groups.values()].map(group => ({ ...group, orders: [...group.orders].sort() })).sort((a, b) => b.pieces - a.pieces || a.title.localeCompare(b.title) || a.reason.localeCompare(b.reason));
}

async function permission(ctx: AgentContext): Promise<{ given: boolean; failed: boolean }> {
  const { data, error } = await ctx.db.from("provider_connections").select("granted_scope,last_read_summary").eq("business_id", ctx.actor.businessId).eq("provider", "shopify").limit(1);
  const row = (data as { granted_scope: string[]; last_read_summary: { returnsFailed?: boolean } | null }[] | null)?.[0];
  if (error || !row) throw new AuthError("This could not be read. Try again.", 503);
  return { given: row.granted_scope.includes(RETURNS_PERMISSION), failed: row.last_read_summary?.returnsFailed === true };
}
const read = (ctx: AgentContext, shop: string, item: string | null) => askShop<Returned[]>(ctx, shop, "channel_return_reasons_of", { p_item: item, p_entities: ctx.entities, p_since: new Date(ctx.now.getTime() - DAYS * 86_400_000).toISOString() }).then(grouped);

export const agent: AgentModule = {
  async count(ctx) { return shopOfContext(ctx) && !(await permission(ctx)).given ? "Needs one more permission" : null; },
  lines: {
    async item_returns(ctx, params) {
      const shop = shopOfContext(ctx), item = params.get("product") || "";
      if (!shop || !/^[0-9a-f-]{36}$/i.test(item) || !(await permission(ctx)).given) return [];
      return (await read(ctx, shop, item)).slice(0, 6).map(group => ({ kind: "row" as const, title: `${group.reason} · said online`, detail: [group.choice, ordersWords(group.orders)].filter(Boolean).join(" · "), value: count(group.pieces, "pc", "pcs") }));
    },
  },
  views: {
    async list(ctx): Promise<View | null> {
      const shop = shopOfContext(ctx);
      if (!shop) return null;
      const title = "Why pieces come back", { given, failed } = await permission(ctx);
      if (!given) return { title, context: "Shopify", sections: [], top: "This needs one more permission from Shopify: to read returns. Threadflo has not asked for it yet, so nothing is read and nothing shows on your items." };
      const groups = await read(ctx, shop, null), rows: Row[] = groups.slice(0, SHOWN).map(group => ({ title: [group.title, group.choice].filter(Boolean).join(" · "), detail: `${group.reason} · ${ordersWords(group.orders)}`, value: count(group.pieces, "pc", "pcs"), ...(group.product && { href: `/more/products/${group.product}` }) }));
      return { title, context: "Shopify · Said online", top: failed ? "Shopify did not give its returns at the last update, so the newest may be missing." : undefined,
        sections: [{ heading: rows.length ? "Reasons given online" : "No returns read from Shopify", rows }],
        bottom: `${groups.length > SHOWN ? `Showing ${SHOWN} of ${groups.length}. ` : ""}The reason chosen in Shopify for each piece, on orders from the last 6 months that Threadflo has read. What a customer wrote is not read. Returns at your counter are on each item.` };
    },
  },
};
