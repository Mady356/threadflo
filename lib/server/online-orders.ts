import { AuthError } from "@/lib/server/auth";
import type { OperationalActor } from "@/lib/server/operational/authz";
import { salesDatabase } from "@/lib/server/sales-database";
import { itemsForCode } from "@/lib/server/purchase-item-origins";
import { signInEnded } from "@/lib/integrations/providers/shopify";
import { shopifyVariantReviewReleased } from "@/lib/integrations/shopify/availability";
import { shopifyCommerceEnabled } from "@/lib/integrations/shopify/commerce-read";
import { onlineOrder, orderGid, shopifyOrderUrl, type OnlineDetail, type OnlinePage, type OnlineShop, type StoredOrder } from "@/lib/threadflo/online-orders";
import { saleableUnit } from "@/lib/threadflo/retail-workflow";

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
async function shopOf(db: Db, actor: OperationalActor): Promise<{ shop: OnlineShop; account: string }> {
  if (!shopifyCommerceEnabled()) return { shop: shopFor(actor), account: "" };
  const row = await shopRow(db, actor), shop = shopFor(actor, row), read = row?.last_read_summary ?? {};
  if (!row) return { shop: { ...shop, state: "not_connected" }, account: "" };
  if (!row.granted_scope.includes("read_orders")) return { shop: { ...shop, state: "not_allowed" }, account: "" };
  return { account: row.account_id, shop: { ...shop, state: read.ordersReadAt ? "ready" : "never", updatedAt: read.ordersReadAt ?? null, failed: read.ordersFailed === true, complete: read.ordersComplete !== false } };
}

/** The Threadflo item a person confirmed for each variant. One Shopify has changed or removed since then needs a new decision, so it is not used. */
async function confirmedItems(db: Db, actor: OperationalActor, account: string, variants: string[]) {
  const items = new Map<string, string>();
  for (const part of chunks([...new Set(variants)], 60)) {
    const of = (table: string, columns: string) => db.from(table).select(columns).eq("business_id", actor.businessId).eq("provider", "shopify").eq("provider_account_id", account).in("external_variant_id", part);
    const [mappings, seen] = await Promise.all([of("channel_variant_mappings", "external_variant_id,product_id,decided_fingerprint").eq("decision", "confirmed"), of("channel_variant_observations", "external_variant_id,fingerprint,deleted_at")]);
    if (mappings.error || seen.error) throw unavailable();
    const now = new Map((seen.data as unknown as { external_variant_id: string; fingerprint: string; deleted_at: string | null }[]).map(row => [row.external_variant_id, row]));
    for (const row of mappings.data as unknown as { external_variant_id: string; product_id: string; decided_fingerprint: string }[]) {
      const current = now.get(row.external_variant_id);
      if (current && !current.deleted_at && current.fingerprint === row.decided_fingerprint) items.set(row.external_variant_id, row.product_id);
    }
  }
  return items;
}

/**
 * Sellable pieces of each item in these stores, by the same rule Sell uses. A piece with a karigar or on its way is not in a store.
 * An item Threadflo has never recorded a piece of is left out: nobody has counted it, which is not the same as none.
 */
export async function storeStock(db: Db, actor: OperationalActor, entities: string[], products: string[]) {
  const stock = new Map<string, number>();
  if (!products.length) return stock;
  const [places, ...parts] = await Promise.all([db.from("inventory_locations").select("id,location_type").in("company_entity_id", entities),
    ...chunks(products, 2000).map(part => db.rpc("sales_catalogue_stock_summary", { p_group: actor.businessGroupId, p_products: part }))]);
  if (places.error || parts.some(part => part.error || !Array.isArray(part.data))) throw unavailable();
  const here = new Set((places.data as { id: string; location_type: string | null }[]).filter(row => !["external_party", "transit"].includes(row.location_type ?? "")).map(row => row.id));
  for (const unit of parts.flatMap(part => part.data as { product_id: string; location_id: string; status: string; quantity: unknown; metadata: Record<string, unknown> }[]))
    stock.set(unit.product_id, (stock.get(unit.product_id) ?? 0) + (here.has(unit.location_id) && saleableUnit(unit) ? Number(unit.quantity) : 0));
  return stock;
}

async function present(db: Db, actor: OperationalActor, entity: string, account: string, rows: StoredOrder[]) {
  const items = await confirmedItems(db, actor, account, rows.flatMap(row => row.lines.flatMap(line => line.variant ?? [])));
  const stock = await storeStock(db, actor, [entity], [...new Set(items.values())]);
  return rows.map(row => onlineOrder(row, items, stock));
}

export async function onlineOrders(actor: OperationalActor, input: { entity: string; view: "to_send" | "done"; query: string; offset: number; limit?: number }): Promise<OnlinePage> {
  const db = salesDatabase(), { shop, account } = await shopOf(db, actor), limit = input.limit ?? pageSize;
  if (shop.state !== "ready") return { shop, orders: [], total: 0, next: null };
  let variants: string[] = [];
  if (input.query) {
    // A scanned label carries Threadflo's own code, which Shopify does not know.
    const products = await itemsForCode(db, actor, input.entity, input.query);
    if (products.length) {
      const { data, error } = await db.from("channel_variant_mappings").select("external_variant_id").eq("business_id", actor.businessId).eq("provider", "shopify").eq("provider_account_id", account).eq("decision", "confirmed").in("product_id", products);
      if (error) throw unavailable();
      variants = (data as { external_variant_id: string }[]).map(row => row.external_variant_id);
    }
  }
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
