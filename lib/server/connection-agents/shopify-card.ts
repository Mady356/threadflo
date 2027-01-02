/**
 * What Threadflo's card inside Shopify asks (agent 9, a trial): for a product, how many pieces are in the shop and with a karigar, and
 * when those are due. Counts and dates only, beside Shopify's own id for the product. No customer, order, price or name of a karigar.
 * Pieces in the shop are counted by the rule Sell uses, and pieces with a karigar as "Orders that can go today" counts them (karigar-pieces.ts).
 */
import { shopifyConfig } from "@/lib/integrations/providers/shopify";
import { shopifyCommerceEnabled } from "@/lib/integrations/shopify/commerce-read";
import { shopOfToken } from "@/lib/integrations/shopify/session-token";
import { storeStock } from "@/lib/server/online-orders";
import { salesDatabase } from "@/lib/server/sales-database";
import { agentOn } from "./agent-on";
import { elsewhere } from "./karigar-pieces";
import type { AgentContext } from "./module";
import { choicesOf, matchedOf, type Choice } from "./shopify-choices";

const KEY = "inside-shopify", PRODUCT = /^gid:\/\/shopify\/Product\/\d{1,20}$/, MOST_PRODUCTS = 40;
export type CardProduct = {
  /** Shopify's own id for the product, as it was asked. */
  product: string;
  choices: number; matched: number;
  /** Free pieces in all the business's shops. Null: none of the matched items was ever counted. */
  inShop: number | null;
  /** Pieces that may be one of these choices, but carry no size or colour. */
  noSize: number;
  /** Null: not known for any of them. */
  withKarigar: number | null;
  /** A job typed by hand, or an item of several sizes: there may be more than `withKarigar`. */
  maybeMore: boolean;
  /** The last day one of those pieces is due. Null when a job has no date. */
  due: string | null;
};
export type CardAnswer = { products: CardProduct[]; more: boolean };

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
async function facts(ctx: AgentContext, choices: Choice[]): Promise<CardProduct[]> {
  const items = matchedOf(choices);
  // With no shop of its own, `elsewhere` looks in none as "here". It gives the karigars; the pieces come from the shops themselves.
  const [stock, away] = await Promise.all([storeStock(ctx.db, ctx.actor, ctx.entities, items), elsewhere({ ...ctx, entity: "", entities: [] }, items, new Map())]);
  return [...new Set(choices.map(one => one.product))].map(product => {
    const own = choices.filter(one => one.product === product), matched = own.flatMap(one => one.item ?? []), held = matched.flatMap(item => stock.get(item) ?? []), making = matched.flatMap(item => away.get(item) ?? []), known = making.filter(one => one.making !== null);
    const dates = known.filter(one => one.making! > 0).flatMap(one => one.karigars.length ? one.karigars.map(karigar => karigar.due && /^\d{4}-\d{2}-\d{2}/.test(karigar.due) ? karigar.due.slice(0, 10) : null) : [null]);
    return { product, choices: own.length, matched: matched.length, inShop: held.length ? sum(held.map(one => one.pieces)) : null, noSize: sum(held.map(one => one.unsure)),
      withKarigar: known.length ? sum(known.map(one => one.making!)) : null, maybeMore: making.some(one => one.making === null || one.unsaid), due: dates.length && dates.every(Boolean) ? [...dates].sort().at(-1)! : null };
  });
}

/**
 * One question. Null: refused, and every refusal looks the same. `body` is `{ product: "gid://shopify/Product/1" }`, or
 * `{ withKarigar: true }` for every product that has pieces with one.
 */
export async function answerCard(authorization: string | null, body: () => Promise<unknown>, now = new Date()): Promise<CardAnswer | null> {
  if (!(process.env.THREADFLO_CONNECTION_AGENTS ?? "").trim() || !shopifyCommerceEnabled()) return null;
  const token = /^Bearer ([\w.-]+)$/.exec(authorization ?? "")?.[1], shop = token ? shopOfToken(token, shopifyConfig(), now.getTime()) : null;
  if (!shop) return null;
  const db = salesDatabase(), { data, error } = await db.from("provider_connections").select("business_id").eq("provider", "shopify").eq("account_id", shop);
  if (error) throw new Error("unavailable");
  const on: string[] = [];
  for (const row of (data ?? []) as { business_id: string }[]) if (await agentOn(row.business_id, KEY, db)) on.push(row.business_id);
  // One shop in two businesses: nobody can say whose pieces are meant.
  if (on.length !== 1) return null;
  const business = on[0], given = await body() as { product?: unknown; withKarigar?: unknown } | null, product = typeof given?.product === "string" && PRODUCT.test(given.product) ? given.product : null;
  if (!product && given?.withKarigar !== true) return null;
  const groups = await db.from("business_groups").select("id").eq("auth_business_id", business).limit(1);
  if (groups.error) throw new Error("unavailable");
  const group = (groups.data as { id: string }[])[0]?.id ?? business, shops = await db.from("company_entities").select("id").eq("business_group_id", group);
  if (shops.error) throw new Error("unavailable");
  const ctx: AgentContext = { actor: { userId: "", businessId: business, businessGroupId: group, role: "viewer", isDemo: false } as unknown as AgentContext["actor"], db, entity: "", entities: (shops.data as { id: string }[]).map(row => row.id),
    now, settings: {}, connected: new Map([["shopify", shop]]), on: new Set([KEY]), needs: async () => [], says: async () => [] };
  const found = await facts(ctx, await choicesOf(ctx, shop, product ? [product] : null));
  // Only the time is kept, for the agent's own page. The card is answered whether or not it could be.
  await db.rpc("shopify_card_asked", { p_business: business, p_account: shop, p_at: now.toISOString() });
  if (product) return { products: found.length ? found : [{ product, choices: 0, matched: 0, inShop: null, noSize: 0, withKarigar: null, maybeMore: false, due: null }], more: false };
  const held = found.filter(one => (one.withKarigar ?? 0) > 0).sort((a, b) => b.withKarigar! - a.withKarigar!);
  return { products: held.slice(0, MOST_PRODUCTS), more: held.length > MOST_PRODUCTS };
}
