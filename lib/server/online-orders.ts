import { AuthError } from "@/lib/server/auth";
import type { OperationalActor } from "@/lib/server/operational/authz";
import { salesDatabase } from "@/lib/server/sales-database";
import { itemsForCode } from "@/lib/server/purchase-item-origins";
import { signInEnded } from "@/lib/integrations/providers/shopify";
import { shopifyVariantReviewReleased } from "@/lib/integrations/shopify/availability";
import { shopifyCommerceEnabled } from "@/lib/integrations/shopify/commerce-read";
import { onlineOrder, orderGid, shopifyOrderUrl, type OnlineDetail, type OnlinePage, type OnlineShop, type ShopItem, type ShopStock, type StoredOrder } from "@/lib/threadflo/online-orders";
import { saleableUnit } from "@/lib/threadflo/retail-workflow";
import { pieceFits, type ItemFacts } from "@/lib/threadflo/shop-choice";

/** Reads what the last update stored. Nothing here calls Shopify, records a sale or changes stock. */
type Db = ReturnType<typeof salesDatabase>;
export const pageSize = 25;
const unavailable = () => new AuthError("Online orders are unavailable. Try again.", 503);
const chunks = <T,>(values: T[], size = 100) => Array.from({ length: Math.ceil(values.length / size) }, (_, i) => values.slice(i * size, (i + 1) * size));

type Connection = { account_id: string; granted_scope: string[]; last_error: string | null; last_read_summary: { ordersReadAt?: string | null; ordersComplete?: boolean; ordersFailed?: boolean; catalogueComplete?: boolean } | null };
/** The connected shop. Named columns: the row also holds the shop's tokens, which have no business here. */
export async function shopRow(db: Db, actor: OperationalActor) {
  const { data, error } = await db.from("provider_connections").select("account_id,granted_scope,last_error,last_read_summary").eq("business_id", actor.businessId).eq("provider", "shopify").maybeSingle();
  if (error) throw unavailable();
  return data as Connection | null;
}
/** The shop before anything read from it is known, and what this person may do with it. */
export function shopFor(actor: OperationalActor, row: Connection | null = null): OnlineShop {
  const manages = ["owner", "admin"].includes(actor.role);
  return { state: "off", updatedAt: null, failed: false, signedOut: Boolean(row && signInEnded(row)), complete: true, canUpdate: manages, canMatch: manages && shopifyVariantReviewReleased() };
}
export async function shopOf(db: Db, actor: OperationalActor): Promise<{ shop: OnlineShop; account: string }> {
  if (!shopifyCommerceEnabled()) return { shop: shopFor(actor), account: "" };
  const row = await shopRow(db, actor), shop = shopFor(actor, row), read = row?.last_read_summary ?? {};
  if (!row) return { shop: { ...shop, state: "not_connected" }, account: "" };
  if (!row.granted_scope.includes("read_orders")) return { shop: { ...shop, state: "not_allowed" }, account: "" };
  return { account: row.account_id, shop: { ...shop, state: read.ordersReadAt ? "ready" : "never", updatedAt: read.ordersReadAt ?? null, failed: read.ordersFailed === true, complete: read.ordersComplete !== false } };
}

/** An item a person matched, and which size and colour the shop sells it as. */
export type Matched = ItemFacts & { product: string; options: Record<string, string> };
/** What is known of the shop's items on these orders. Which match still holds is decided in one place, channel_matches. */
export async function shopItems(db: Db, actor: OperationalActor, account: string, variants: string[]) {
  const items = new Map<string, ShopItem>(), matched: Matched[] = [], parts = await Promise.all(chunks([...new Set(variants)], 500).map(part => db.rpc("channel_matches", { p_business: actor.businessId, p_account: account, p_variants: part })));
  if (parts.some(part => part.error || !Array.isArray(part.data))) throw unavailable();
  for (const row of parts.flatMap(part => part.data as { variant: string; product: string | null; on_sale: boolean; options: Record<string, string>; size: string | null; colour: string | null }[])) {
    items.set(row.variant, { item: row.product, onSale: row.on_sale });
    if (row.product) matched.push({ product: row.product, options: row.options, size: row.size, colour: row.colour });
  }
  return { items, matched };
}

/**
 * Sellable pieces of each matched item in these stores, by the same rule Sell uses, and only of the size and colour the shop sells: one
 * item can hold several. A piece with a karigar or on its way is not in a store. An item Threadflo has never recorded a piece of is
 * left out: nobody has counted it, which is not the same as none. One item is matched to one of the shop's items at most.
 */
export async function storeStock(db: Db, actor: OperationalActor, entities: string[], matched: Matched[]) {
  const stock = new Map<string, ShopStock>(), wanted = new Map(matched.map(item => [item.product, item])), products = [...wanted.keys()];
  if (!products.length) return stock;
  const [places, ...parts] = await Promise.all([db.from("inventory_locations").select("id,location_type").in("company_entity_id", entities),
    ...chunks(products, 2000).map(part => db.rpc("sales_catalogue_stock_summary", { p_group: actor.businessGroupId, p_products: part }))]);
  if (places.error || parts.some(part => part.error || !Array.isArray(part.data))) throw unavailable();
  const here = new Set((places.data as { id: string; location_type: string | null }[]).filter(row => !["external_party", "transit"].includes(row.location_type ?? "")).map(row => row.id));
  for (const unit of parts.flatMap(part => part.data as { product_id: string; location_id: string; status: string; quantity: unknown; metadata: Record<string, unknown> }[])) {
    const item = wanted.get(unit.product_id)!, count = stock.get(unit.product_id) ?? { pieces: 0, unsure: 0 }, fits = pieceFits(unit.metadata, item, item.options);
    stock.set(unit.product_id, count);
    if (fits === "no" || !here.has(unit.location_id) || !saleableUnit(unit)) continue;
    count[fits === "yes" ? "pieces" : "unsure"] += Number(unit.quantity);
  }
  return stock;
}

/** The orders as the screens show them, with the match and the stock behind each item. */
export async function presentWith(db: Db, actor: OperationalActor, entity: string, account: string, rows: StoredOrder[], now?: Date) {
  const { items, matched } = await shopItems(db, actor, account, rows.flatMap(row => row.lines.flatMap(line => line.variant ?? []))), stock = await storeStock(db, actor, [entity], matched);
  return { orders: rows.map(row => onlineOrder(row, items, stock, now)), matched, stock };
}
const present = async (...args: Parameters<typeof presentWith>) => (await presentWith(...args)).orders;

/** The shop's items matched to what a typed or scanned code stands for. A scanned label carries Threadflo's own code, which Shopify does not know. */
export async function variantsForCode(db: Db, actor: OperationalActor, entity: string, account: string, code: string): Promise<string[]> {
  const products = await itemsForCode(db, actor, entity, code);
  if (!products.length) return [];
  const { data, error } = await db.from("channel_variant_mappings").select("external_variant_id").eq("business_id", actor.businessId).eq("provider", "shopify").eq("provider_account_id", account).eq("decision", "confirmed").in("product_id", products);
  if (error) throw unavailable();
  return (data as { external_variant_id: string }[]).map(row => row.external_variant_id);
}

export async function onlineOrders(actor: OperationalActor, input: { entity: string; view: "to_send" | "done"; query: string; offset: number; limit?: number }): Promise<OnlinePage> {
  const db = salesDatabase(), { shop, account } = await shopOf(db, actor), limit = input.limit ?? pageSize;
  if (shop.state !== "ready") return { shop, orders: [], total: 0, next: null };
  const variants = input.query ? await variantsForCode(db, actor, input.entity, account, input.query) : [];
  const { data, error } = await db.rpc("channel_orders_page", { p_business: actor.businessId, p_account: account, p_view: input.view, p_query: input.query, p_variants: variants, p_offset: input.offset, p_limit: limit });
  if (error || !data) throw unavailable();
  const page = data as { total: number; orders: StoredOrder[] }, after = input.offset + page.orders.length;
  return { shop, orders: await present(db, actor, input.entity, account, page.orders), total: page.total, next: page.orders.length && after < page.total ? after : null };
}

export async function onlineOrderDetail(actor: OperationalActor, entity: string, number: string): Promise<OnlineDetail> {
  const db = salesDatabase(), { shop, account } = await shopOf(db, actor), id = orderGid(number);
  if (!id || shop.state !== "ready") throw new AuthError("This online order is not in Threadflo.", 404);
  const { data, error } = await db.from("channel_orders").select("*").eq("business_id", actor.businessId).eq("provider", "shopify").eq("provider_account_id", account).eq("external_order_id", id).maybeSingle();
  if (error) throw unavailable();
  if (!data) throw new AuthError("This online order is not in Threadflo.", 404);
  return { shop, order: (await present(db, actor, entity, account, [data as StoredOrder]))[0], shopifyUrl: shopifyOrderUrl(account, number) };
}
