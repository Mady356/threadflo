/**
 * 7 · Listing check. One row on an item, only when its Shopify listing lacks something Threadflo read: photos, a description, a choice that
 * is sold out, or that it is not on sale at all. The rules for photos and sold-out choices are the file version's (listing-health.ts).
 * A size chart is never spoken of: shops keep it in the theme, an app, a photo or the words, so nobody can tell from the listing that one is missing.
 */
import { listingHealth } from "@/lib/intelligence/online-selling/listing-health";
import { optionText } from "@/lib/integrations/shopify/reason-text";
import type { AgentModule } from "../module";
import { askShop, shopOfContext } from "../shopify-shop";

export type Listing = { id: string; status: string; photos: number | null; descriptionLength: number; soldOut: string[]; observedAt: string; title: string | null; choices: { id: string; options: Record<string, string> }[] };
const NUMBERS = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"];
const and = (words: string[]) => (words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words.at(-1)}` : words[0]);

/** What the listing lacks, in words. Empty: nothing that was read is missing. What was not read is never called missing. */
export function lacking(listing: Listing): string[] {
  const status = listing.status.toUpperCase(), found: string[] = [], out = new Set(listing.soldOut);
  const report = listingHealth({ asOf: listing.observedAt, exportedAt: listing.observedAt,
    // An unlisted product can still be bought by anyone who has its address.
    products: [{ id: listing.id, title: listing.title, status: status === "UNLISTED" ? "active" : status, images: listing.photos === null ? null : Array.from({ length: listing.photos }, () => ({})) }],
    // A choice that is not sold out may be uncounted or sold beyond its count, so its number is not known here. Null is not zero.
    variants: listing.choices.map(choice => ({ id: choice.id, productId: listing.id, options: choice.options, sku: null, available: out.has(choice.id) ? 0 : null })) });
  const kinds = new Set(report.fixes.map(fix => fix.kind));
  if (status === "DRAFT") found.push("still a draft"); else if (status === "ARCHIVED") found.push("archived in Shopify");
  if (kinds.has("no_images") || kinds.has("few_images")) found.push(`${NUMBERS[listing.photos!].toLowerCase()} ${listing.photos === 1 ? "photo" : "photos"}`);
  if (!listing.descriptionLength) found.push("no description");
  if (kinds.has("all_variants_out_still_active")) found.push("sold out");
  else {
    const gone = new Set(report.fixes.filter(fix => fix.kind === "active_variant_out_of_stock").flatMap(fix => fix.variantIds)), choices = listing.choices.filter(choice => gone.has(choice.id));
    // What is the same on every choice does not tell them apart: of Maroon / L and Maroon / XL, say XL.
    const differs = (name: string) => new Set(listing.choices.map(choice => choice.options[name])).size > 1;
    const names = choices.map(choice => optionText(Object.fromEntries(Object.entries(choice.options).filter(([name]) => differs(name)))));
    if (names.length) found.push(names.length > 3 || names.some(name => !name) ? `${names.length} choices sold out` : `${and(names)} sold out`);
  }
  return found;
}

export const agent: AgentModule = {
  lines: {
    async item(ctx, params) {
      const shop = shopOfContext(ctx), item = params.get("product") || "";
      if (!shop || !/^[0-9a-f-]{36}$/i.test(item)) return [];
      const listings = await askShop<Listing[]>(ctx, shop, "channel_listings_of", { p_item: item, p_entities: ctx.entities });
      return listings.flatMap(listing => {
        const words = lacking(listing).join(" · ");
        return words ? [{ kind: "row" as const, title: listings.length > 1 && listing.title ? `Online listing · ${listing.title}` : "Online listing", detail: words[0].toUpperCase() + words.slice(1) }] : [];
      });
    },
  },
};
