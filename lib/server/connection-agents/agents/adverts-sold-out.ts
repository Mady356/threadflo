/**
 * 27 · Adverts for sold-out pieces. An advert that spent money yesterday and opens a product whose size the shop has run out of.
 * It reads what readers/meta-adverts.ts stored, and counts pieces by the rule Sell and Online orders use, in all the business's shops.
 * It pauses nothing: the owner does that in Meta.
 */
import { count, money, viewHref, type View } from "@/lib/connection-agents/lines";
import { optionText } from "@/lib/integrations/shopify/reason-text";
import { storeStock } from "@/lib/server/online-orders";
import type { ShopStock } from "@/lib/threadflo/online-orders";
import type { AgentContext, AgentModule } from "../module";
import { choicesOf, matchedOf, type Choice } from "../shopify-choices";
import { askShop, shopOfContext } from "../shopify-shop";

/** Meta's own adverts page. It asks for a sign-in and then opens there (looked at on 1 January 2027). */
const META_ADVERTS = "https://www.facebook.com/adsmanager", NAMED = 6;
type Stored = { ad: string; name: string; spend: number | string; currency: string; observedAt: string; product: string };
export type SoldOutAdvert = { ad: string; name: string; spend: number; observedAt: string; product: string; words: string; item: string };

const isOut = (one: Choice, stock: Map<string, ShopStock>) => {
  // No entry: nobody ever counted the item. A piece with no size written may be the one asked for. Neither is sold out.
  const held = one.item ? stock.get(one.item) : undefined;
  return Boolean(held && held.pieces <= 0 && held.unsure <= 0);
};
/** "XL is sold out". Null: nothing the shop sells online is known to be gone. */
export function soldOutWords(choices: Choice[], stock: Map<string, ShopStock>): string | null {
  const sold = choices.filter(one => one.onSale), out = sold.filter(one => isOut(one, stock));
  if (!out.length) return null;
  // What is the same on every choice does not tell them apart: of Maroon / L and Maroon / XL, say XL.
  const differ = [...new Set(sold.flatMap(one => Object.keys(one.options)))].filter(name => new Set(sold.map(one => one.options[name])).size > 1);
  if (out.length === sold.length) return sold.length === 1 ? "it is sold out" : differ.every(name => /\bsizes?\b/i.test(name)) ? "every size is sold out" : "all of it is sold out";
  const names = out.map(one => optionText(Object.fromEntries(differ.map(name => [name, one.options[name] ?? ""]))));
  if (names.some(name => !name)) return `${count(out.length, "choice")} ${out.length === 1 ? "is" : "are"} sold out`;
  const said = names.length > NAMED ? [...names.slice(0, NAMED - 1), `${names.length - NAMED + 1} more`] : names;
  return said.length === 1 ? `${said[0]} is sold out` : `${said.slice(0, -1).join(", ")} and ${said.at(-1)} are sold out`;
}

const indiaDay = (date: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(date);
async function soldOutAdverts(ctx: AgentContext, item: string | null): Promise<SoldOutAdvert[] | null> {
  const shop = shopOfContext(ctx), ads = ctx.connected.get("meta_ads");
  if (!shop || !ads) return null;
  // "Yesterday" has to be true on the day it is read. What was read on an earlier day is silent until Meta is read again.
  const day = indiaDay(new Date(ctx.now.getTime() - 86_400_000)), stored = (await askShop<Stored[]>(ctx, shop, "meta_adverts_of", { p_ads_account: ads, p_day: day, p_item: item })).filter(one => one.currency === "INR" && Number(one.spend) > 0);
  // Two products at one address: nobody knows which the advert is for.
  const adverts = stored.filter(one => stored.filter(other => other.ad === one.ad).length === 1);
  if (!adverts.length) return [];
  const choices = await choicesOf(ctx, shop, [...new Set(adverts.map(one => one.product))]), stock = await storeStock(ctx.db, ctx.actor, ctx.entities, matchedOf(choices));
  return adverts.flatMap(one => {
    const own = choices.filter(choice => choice.product === one.product), words = soldOutWords(own, stock), first = own.find(choice => choice.onSale && isOut(choice, stock));
    return words && first ? [{ ad: one.ad, name: one.name, spend: Number(one.spend), observedAt: one.observedAt, product: one.product, words, item: first.item! }] : [];
  });
}

export const agent: AgentModule = {
  async count(ctx) {
    const found = await soldOutAdverts(ctx, null);
    return found?.length ? count(found.length, "advert") : null;
  },
  lines: {
    async item(ctx, params) {
      const item = params.get("product") || "";
      if (!/^[0-9a-f-]{36}$/i.test(item)) return [];
      // One row for each product: two of them can be out of different sizes.
      const all = await soldOutAdverts(ctx, item) ?? [], products = [...new Set(all.map(one => one.product))].map(product => all.filter(one => one.product === product));
      return products.map(found => ({ kind: "row" as const, title: found.length === 1 ? "Advert running" : `${found.length} adverts running`,
        detail: `${money(found.reduce((sum, one) => sum + one.spend, 0))} spent yesterday · ${found[0].words}`, href: viewHref("adverts-sold-out", "list") }));
    },
  },
  views: {
    async list(ctx): Promise<View | null> {
      const found = await soldOutAdverts(ctx, null);
      if (!found) return null;
      const read = found.map(one => one.observedAt).sort().at(-1);
      return { title: "Adverts for sold-out pieces", context: "Meta ads",
        top: "These adverts spent money yesterday on something you have run out of. Threadflo cannot pause one. You do that in Meta.",
        sections: [{ heading: found.length ? count(found.length, "advert") : "Nothing to show", rows: found.map(one => ({ title: one.name, detail: `${money(one.spend)} spent yesterday · ${one.words}`, href: `/more/products/${one.item}` })) }],
        bottom: read ? `Read from Meta ${new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }).format(new Date(read))}. One you paused since then can still be listed.` : undefined,
        actions: [{ kind: "link", label: "Open your adverts in Meta", href: META_ADVERTS, external: true }] };
    },
  },
};
