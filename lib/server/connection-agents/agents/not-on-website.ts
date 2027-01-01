/**
 * 6 · Not on your website. Finished pieces in the store the person is working in, whose item no Shopify listing is matched to. That is all
 * it claims: a listing may exist that nobody matched yet, and the page says so. It is silent until the shop has matched at least one item,
 * or every item would be listed. It puts nothing on Shopify.
 */
import { count, viewHref, type View } from "@/lib/connection-agents/lines";
import { shopifyVariantReviewReleased } from "@/lib/integrations/shopify/availability";
import type { AgentContext, AgentModule } from "../module";
import { askShop, shopOfContext } from "../shopify-shop";
import { manages } from "../state";

type Unlisted = { matched: number; unmatched: number; items: number; pieces: number; rows: { id: string; title: string; colour: string | null; size: string | null; pieces: number; photo: boolean }[] };
const SHOWN = 100;
async function unlisted(ctx: AgentContext, limit: number): Promise<Unlisted | null> {
  const shop = shopOfContext(ctx), found = shop ? await askShop<Unlisted>(ctx, shop, "channel_unlisted_items", { p_group: ctx.actor.businessGroupId, p_entity: ctx.entity, p_limit: limit }) : null;
  return found?.matched ? found : null;
}

export const agent: AgentModule = {
  async count(ctx) {
    // The switch page is not about one store, so with several there is no one number to give.
    const found = ctx.entities.length === 1 ? await unlisted(ctx, 1) : null;
    return found?.pieces ? count(found.pieces, "piece") : null;
  },
  lines: {
    async items(ctx) {
      const found = await unlisted(ctx, 1);
      return found?.pieces ? [{ kind: "row", title: `${count(found.pieces, "piece")} ${found.pieces === 1 ? "is" : "are"} not on your website`, detail: "Finished, in the shop, no listing matched", value: "See", href: viewHref("not-on-website", "list") }] : [];
    },
  },
  views: {
    async list(ctx): Promise<View | null> {
      const found = await unlisted(ctx, SHOWN);
      if (!found) return shopOfContext(ctx) ? { title: "Not on your website", context: "Shopify", back: "/more/products", top: "Match some Shopify products to your items first. Until then Threadflo cannot tell what is missing.", sections: [] } : null;
      const match = found.unmatched > 0 && manages(ctx.actor) && shopifyVariantReviewReleased();
      return { title: "Not on your website", context: `Shopify · ${count(found.pieces, "piece")}`, back: "/more/products",
        top: `Finished pieces in the shop that no Shopify listing is matched to.${found.unmatched ? ` ${count(found.unmatched, "choice")} in Shopify ${found.unmatched === 1 ? "is" : "are"} not matched yet, so some of these may be there already.` : ""}`,
        sections: [{ heading: found.pieces ? count(found.pieces, "piece") : "Nothing is missing", rows: found.rows.map(item => ({ title: [item.title, [item.colour, item.size].filter(Boolean).join(" / ")].filter(Boolean).join(" · "),
          detail: `${count(item.pieces, "pc", "pcs")} in the shop · ${item.photo ? "has a photo" : "needs a photo"}`, href: `/more/products/${item.id}` })) }],
        bottom: found.items > found.rows.length ? `Showing ${found.rows.length} of ${count(found.items, "item")}, the ones with the most pieces first.` : undefined,
        actions: match ? [{ kind: "link", label: "Match products", href: "/more/integrations/shopify-variants" }] : undefined };
    },
  },
};
