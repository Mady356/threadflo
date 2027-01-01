/**
 * 9 · Inside Shopify. A trial. It adds no line in Threadflo: its card is on Shopify's own product page (shopify/extensions/pieces-card) and
 * asks /api/shopify-card (shopify-card.ts). The card was written and never run. All this page can truthfully say is when Shopify last asked.
 */
import type { AgentModule } from "../module";
import { shopOfContext } from "../shopify-shop";

export const agent: AgentModule = {
  async count(ctx) {
    const shop = shopOfContext(ctx);
    if (!shop) return null;
    const { data, error } = await ctx.db.from("shopify_card_asks").select("last_asked_at").eq("business_id", ctx.actor.businessId).eq("provider_account_id", shop).maybeSingle();
    if (error) return null;
    const at = (data as { last_asked_at: string } | null)?.last_asked_at;
    return at ? `Last asked ${new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }).format(new Date(at))}` : "Shopify has not asked yet";
  },
};
