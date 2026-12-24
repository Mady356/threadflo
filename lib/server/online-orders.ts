import { AuthError } from "@/lib/server/auth";
import type { OperationalActor } from "@/lib/server/operational/authz";
import { salesDatabase } from "@/lib/server/sales-database";
import { itemsForCode } from "@/lib/server/purchase-item-origins";
import { shopifyVariantReviewReleased } from "@/lib/integrations/shopify/availability";
import { shopifyCommerceEnabled } from "@/lib/integrations/shopify/commerce-read";
import { onlineOrder, orderGid, shopifyOrderUrl, type OnlineDetail, type OnlinePage, type OnlineShop, type StoredOrder } from "@/lib/threadflo/online-orders";
import { saleableUnit } from "@/lib/threadflo/retail-workflow";

/** Reads what the last update stored. Nothing here calls Shopify, records a sale or changes stock. */
type Db = ReturnType<typeof salesDatabase>;
export const pageSize = 25;
const unavailable = () => new AuthError("Online orders are unavailable. Try again.", 503);
const chunks = <T,>(values: T[], size = 100) => Array.from({ length: Math.ceil(values.length / size) }, (_, i) => values.slice(i * size, (i + 1) * size));

type Connection = { account_id: string; granted_scope: string[]; last_read_summary: { ordersReadAt?: string | null; ordersComplete?: boolean; ordersFailed?: boolean } | null };
async function shopOf(db: Db, actor: OperationalActor): Promise<{ shop: OnlineShop; account: string }> {
  const manages = ["owner", "admin"].includes(actor.role);
  const shop: OnlineShop = { state: "off", updatedAt: null, failed: false, complete: true, canUpdate: manages, canMatch: manages && shopifyVariantReviewReleased() };
  if (!shopifyCommerceEnabled()) return { shop, account: "" };
  // Named columns: the row also holds the shop's tokens, which have no business here.
  const { data, error } = await db.from("provider_connections").select("account_id,granted_scope,last_read_summary").eq("business_id", actor.businessId).eq("provider", "shopify").maybeSingle();
  if (error) throw unavailable();
  const row = data as Connection | null, read = row?.last_read_summary ?? {};
  if (!row) return { shop: { ...shop, state: "not_connected" }, account: "" };
  if (!row.granted_scope.includes("read_orders")) return { shop: { ...shop, state: "not_allowed" }, account: "" };
  return { account: row.account_id, shop: { ...shop, state: read.ordersReadAt ? "ready" : "never", updatedAt: read.ordersReadAt ?? null, failed: read.ordersFailed === true, complete: read.ordersComplete !== false } };
}

/** The Threadflo item a founder confirmed for each variant. One Shopify has changed or removed since then needs a new decision, so it is not used. */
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

/** Sellable pieces of each item in this store, by the same rule Sell uses. */
async function storeStock(db: Db, actor: OperationalActor, entity: string, products: string[]) {
  const stock = new Map<string, number>();
  if (!products.length) return stock;
  const [places, units] = await Promise.all([db.from("inventory_locations").select("id").eq("company_entity_id", entity), db.rpc("sales_catalogue_stock_summary", { p_group: actor.businessGroupId, p_products: products })]);
  if (places.error || units.error || !Array.isArray(units.data)) throw unavailable();
  const here = new Set((places.data as { id: string }[]).map(row => row.id));
  for (const unit of units.data as { product_id: string; location_id: string; status: string; quantity: unknown; metadata: Record<string, unknown> }[])
    if (here.has(unit.location_id) && saleableUnit(unit)) stock.set(unit.product_id, (stock.get(unit.product_id) ?? 0) + Number(unit.quantity));
  return stock;
}

async function present(db: Db, actor: OperationalActor, entity: string, account: string, rows: StoredOrder[]) {
  const items = await confirmedItems(db, actor, account, rows.flatMap(row => row.lines.flatMap(line => line.variant ?? [])));
  const stock = await storeStock(db, actor, entity, [...new Set(items.values())]);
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
