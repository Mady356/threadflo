/** What the agents that read a connected Shopify shop share. They read what the last update stored and never call Shopify. */
import { AuthError } from "@/lib/server/auth";
import { shopifyCommerceEnabled } from "@/lib/integrations/shopify/commerce-read";
import type { AgentContext } from "./module";

/** The connected shop's address. Null where online orders themselves would not be shown: the reading is off, or the person works in no store. */
export const shopOfContext = (ctx: AgentContext) => (shopifyCommerceEnabled() && ctx.entities.length ? ctx.connected.get("shopify") ?? null : null);
/** An order still to send with something a customer chose or typed on it, and those lines. Kept only while "Custom orders to make" (4) is on. */
export type CustomOrder = { id: string; name: string; placedAt: string; lines: string[] };
export async function customOrders(ctx: AgentContext): Promise<CustomOrder[]> {
  const shop = shopOfContext(ctx);
  return shop ? askShop<CustomOrder[]>(ctx, shop, "channel_custom_orders") : [];
}
/** One of the database's own answers about this shop. An error says only that it could not be read. */
export async function askShop<T>(ctx: AgentContext, shop: string, name: string, more: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await ctx.db.rpc(name, { p_business: ctx.actor.businessId, p_account: shop, ...more });
  if (error || data === null || data === undefined) throw new AuthError("This could not be read. Try again.", 503);
  return data as T;
}
