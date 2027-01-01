import { AuthError } from "@/lib/server/auth";
import type { OperationalActor } from "@/lib/server/operational/authz";
import { salesDatabase } from "@/lib/server/sales-database";
import { allowedEntities } from "@/lib/server/sales-workspace";
import { pageSize, shopFor, shopRow, storeStock, type Matched } from "@/lib/server/online-orders";
import { shopifyCommerceEnabled } from "@/lib/integrations/shopify/commerce-read";
import { optionText } from "@/lib/integrations/shopify/reason-text";
import type { OnlineShop } from "@/lib/threadflo/online-orders";
import { compareStock, type ShopifyNext, type StockPage } from "@/lib/threadflo/stock-differences";

/** Compares what the last update stored with Threadflo's own count. Nothing here calls Shopify or changes a count on either side. */
const unavailable = () => new AuthError("Stock could not be compared. Try again.", 503);
type Matches = { readAt: string | null; unmatched: number; items: (Matched & { title: string | null; available: number | null; waiting: number })[] };

async function compared(actor: OperationalActor, allowed?: string[]) {
  if (!["owner", "admin"].includes(actor.role)) throw new AuthError("Only an owner or admin can compare stock.", 403);
  if (!shopifyCommerceEnabled()) throw new AuthError("Not found", 404);
  const db = salesDatabase(), row = await shopRow(db, actor), shop = shopFor(actor, row);
  const without = (state: OnlineShop["state"]) => ({ db, row, stores: 0, matches: null, shop: { ...shop, state }, ...compareStock([]) });
  if (!row) return without("not_connected");
  if (!row.granted_scope.includes("read_inventory")) return without("not_allowed");
  const { data, error } = await db.rpc("channel_stock_matches", { p_business: actor.businessId, p_account: row.account_id });
  if (error || !data) throw unavailable();
  const matches = data as Matches;
  if (!matches.readAt) return without("never");
  // Shopify gives one number for the whole shop, so every store of the business is counted beside it.
  const stores = allowed ?? await allowedEntities(actor), stock = await storeStock(db, actor, stores, matches.items);
  const pairs = matches.items.map(item => ({ item: item.product, name: [item.title || "Untitled product", optionText(item.options)].filter(Boolean).join(" · "),
    threadflo: stock.get(item.product)?.pieces ?? null, unsure: stock.get(item.product)?.unsure ?? 0, shopify: item.available, waiting: item.waiting }));
  // Products are read last, so an error in the last update means they did not finish, even when orders did.
  const read: OnlineShop = { ...shop, state: "ready", updatedAt: matches.readAt, failed: Boolean(row.last_error), complete: row.last_read_summary?.catalogueComplete !== false };
  return { db, row, stores: stores.length, matches, shop: read, ...compareStock(pairs) };
}

export async function stockDifferences(actor: OperationalActor, offset = 0): Promise<StockPage> {
  const { db, row, shop, stores, matches, differences, agree, noStock, noSize, notCounted } = await compared(actor), next = offset + pageSize;
  let shopifyCounts = false;
  if (matches && row) {
    // Who the owner chose to count stock, on the matching screen.
    const { data, error } = await db.from("channel_stock_authority").select("source,provider_account_id").eq("business_id", actor.businessId).eq("role", "primary").is("location_id", null).is("revoked_at", null).maybeSingle();
    if (error) throw unavailable();
    shopifyCounts = data?.source === "provider_account" && data.provider_account_id === row.account_id;
  }
  return { shop, stores, shopifyCounts, differences: differences.slice(offset, next), total: differences.length, next: next < differences.length ? next : null, agree, unmatched: matches?.unmatched ?? 0, noStock, noSize, notCounted };
}

/** The differences of these items only, with the match behind each. `stores`: every store of the business this person may see. */
export async function differencesOf(actor: OperationalActor, items: Set<string>, stores: string[]) {
  const { matches, differences } = await compared(actor, stores);
  return { differences: differences.filter(one => items.has(one.item)), matched: new Map((matches?.items ?? []).filter(one => items.has(one.product)).map(one => [one.product, one as Matched])) };
}

/** The numbers on the Shopify page. One that is not known is null, never zero. */
export async function shopifyNext(actor: OperationalActor): Promise<ShopifyNext> {
  const { db, row, shop, matches, differences, agree, noStock, noSize, notCounted } = await compared(actor);
  let toSend: number | null = null;
  if (row?.last_read_summary?.ordersReadAt) {
    const { data, error } = await db.rpc("channel_orders_page", { p_business: actor.businessId, p_account: row.account_id, p_view: "to_send", p_query: "", p_variants: [], p_offset: 0, p_limit: 1 });
    if (error || !data) throw unavailable();
    toSend = (data as { total: number }).total;
  }
  return { toSend, toReview: matches && shop.canMatch ? matches.unmatched : null, toCheck: matches ? differences.length : null, matched: differences.length + agree + noStock + noSize + notCounted };
}
