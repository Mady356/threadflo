/**
 * Reads a connected shop's orders, products and stock into Threadflo's channel tables. Queries only: no mutation exists here.
 * Orders are evidence of what Shopify holds. Nothing here records a sale, reserves a piece or changes stock.
 * No query asks for a customer, contact, address or note. Shopify returns orders from the last 60 days.
 * Off unless THREADFLO_SHOPIFY_COMMERCE=1, because it needs migration 20261224060000.
 */
import { randomUUID } from "node:crypto";
import { ProviderError } from "../providers/store";
import { label } from "../../provider-normalizers/variant-mapping";
import type { ObservationInput } from "./variant-review";

export const shopifyCommerceEnabled = () => process.env.THREADFLO_SHOPIFY_COMMERCE === "1";
export type Query = <T>(query: string, variables: Record<string, unknown>) => Promise<T>;
export type Rpc = (name: string, args: Record<string, unknown>) => Promise<unknown>;

const LINES = 20, ORDERS = 10, VARIANTS = 100;
const money = "{ shopMoney { amount currencyCode } }";
export const ORDERS_QUERY = `query ThreadfloOrders($after: String, $filter: String!) {
  orders(first: ${ORDERS}, after: $after, sortKey: UPDATED_AT, query: $filter) { pageInfo { hasNextPage endCursor } nodes {
    id name createdAt processedAt updatedAt cancelledAt test displayFinancialStatus displayFulfillmentStatus currencyCode paymentGatewayNames
    currentTotalPriceSet ${money} totalOutstandingSet ${money}
    lineItems(first: ${LINES}) { pageInfo { hasNextPage } nodes { id title variantTitle sku currentQuantity unfulfilledQuantity variant { id } discountedTotalSet ${money} } }
  } }
}`;
export const VARIANTS_QUERY = `query ThreadfloVariants($after: String) {
  productVariants(first: ${VARIANTS}, after: $after) { pageInfo { hasNextPage endCursor } nodes {
    id sku inventoryQuantity selectedOptions { name value } inventoryItem { id tracked } product { id title }
  } }
}`;

type Page<T> = { pageInfo: { hasNextPage: boolean; endCursor?: string | null }; nodes: T[] };
type Money = { shopMoney: { amount: string; currencyCode: string } };
type OrderNode = {
  id: string; name: string; createdAt: string; processedAt: string | null; updatedAt: string; cancelledAt: string | null; test: boolean;
  displayFinancialStatus: string | null; displayFulfillmentStatus: string; currencyCode: string; paymentGatewayNames: string[];
  currentTotalPriceSet: Money; totalOutstandingSet: Money;
  lineItems: Page<{ id: string; title: string; variantTitle: string | null; sku: string | null; currentQuantity: number; unfulfilledQuantity: number; variant: { id: string } | null; discountedTotalSet: Money }>;
};
type VariantNode = {
  id: string; sku: string | null; inventoryQuantity: number | null; selectedOptions: { name: string; value: string }[];
  inventoryItem: { id: string; tracked: boolean } | null; product: { id: string; title: string };
};

const unreadable = () => new ProviderError("Shopify sent something Threadflo could not read. Nothing was changed.", "read_failed", 502);
const amount = (value: Money, currency: string) => {
  const { amount: text, currencyCode } = value.shopMoney;
  if (currencyCode !== currency || !/^-?\d{1,12}(\.\d{1,4})?$/.test(text)) throw unreadable();
  return text;
};
/** Shopify's price fields are decimal strings and stay strings, so no total passes through floating point. */
export function orderRow(o: OrderNode) {
  if (!o.id || !o.name || Number.isNaN(Date.parse(o.updatedAt))) throw unreadable();
  return {
    id: o.id, name: o.name, placedAt: o.processedAt ?? o.createdAt, updatedAt: o.updatedAt, cancelledAt: o.cancelledAt, isTest: o.test,
    financialStatus: o.displayFinancialStatus, fulfilmentStatus: o.displayFulfillmentStatus, currency: o.currencyCode,
    total: amount(o.currentTotalPriceSet, o.currencyCode), outstanding: amount(o.totalOutstandingSet, o.currencyCode), paymentMethods: o.paymentGatewayNames,
    lines: o.lineItems.nodes.map(l => ({
      id: l.id, title: l.title, option: l.variantTitle, sku: l.sku, variant: l.variant?.id ?? null,
      quantity: l.currentQuantity, toSend: l.unfulfilledQuantity, total: amount(l.discountedTotalSet, o.currencyCode),
    })),
    linesComplete: !o.lineItems.pageInfo.hasNextPage,
  };
}
export const variantRow = (v: VariantNode): ObservationInput => ({
  id: v.id, productId: v.product.id, inventoryItemId: v.inventoryItem?.id ?? null, productTitle: v.product.title,
  options: Object.fromEntries(v.selectedOptions.map(o => [label(o.name), o.value])), sku: v.sku,
});

async function eachPage<T>(read: (after: string | null) => Promise<Page<T>>, store: (nodes: T[]) => Promise<void>, deadline: number) {
  const seen = new Set<string>();
  let after: string | null = null;
  for (;;) {
    if (Date.now() >= deadline) return false;
    const page: Page<T> = await read(after);
    if (!page || !Array.isArray(page.nodes)) throw unreadable();
    await store(page.nodes);
    if (!page.pageInfo.hasNextPage) return true;
    // A cursor that is missing or repeats would loop for ever, or end early and look complete.
    const next = page.pageInfo.endCursor;
    if (!next || seen.has(next)) throw unreadable();
    seen.add(next); after = next;
  }
}

const OVERLAP_MS = 10 * 60_000, WINDOW_MS = 60 * 86_400_000;
/**
 * `since` is the newest order change a previous read stored. Orders come oldest change first, so a read that runs out of
 * time keeps what it stored and the next one carries on from there. The small overlap covers changes made during a read.
 */
export async function readOrders(query: Query, rpc: Rpc, at: { businessId: string; account: string; since: string | null; deadline: number; now?: number }) {
  const now = at.now ?? Date.now(), floor = now - WINDOW_MS, since = at.since ? Date.parse(at.since) - OVERLAP_MS : NaN;
  const filter = `updated_at:>='${new Date(Number.isNaN(since) ? floor : Math.max(floor, since)).toISOString()}'`;
  let read = 0, upTo = at.since;
  const complete = await eachPage<OrderNode>(async after => (await query<{ orders: Page<OrderNode> }>(ORDERS_QUERY, { after, filter })).orders, async nodes => {
    if (!nodes.length) return;
    await rpc("record_channel_orders", { p_business: at.businessId, p_account: at.account, p_observed_at: new Date(now).toISOString(), p_orders: nodes.map(orderRow) });
    read += nodes.length;
    for (const o of nodes) if (!upTo || Date.parse(o.updatedAt) > Date.parse(upTo)) upTo = o.updatedAt;
  }, at.deadline);
  return { read, upTo, complete };
}

/** Products and stock are published only after every page arrived, so a broken read never makes a product disappear. */
export async function readCatalogue(query: Query, rpc: Rpc, at: { businessId: string; account: string; deadline: number; now?: number }) {
  const observed = new Date(at.now ?? Date.now()).toISOString(), run = `read:${randomUUID()}`;
  const base = { p_business: at.businessId, p_account: at.account, p_observed_at: observed };
  let variants = 0, pages = 0, complete = false;
  try {
    complete = await eachPage<VariantNode>(async after => (await query<{ productVariants: Page<VariantNode> }>(VARIANTS_QUERY, { after })).productVariants, async nodes => {
      if (!nodes.length) return;
      await rpc("record_channel_sync_page", { ...base, p_run: run, p_operation: `${run}:page:${pages}`, p_ordinal: pages, p_variants: nodes.map(variantRow) });
      await rpc("record_channel_stock", { ...base, p_complete: false,
        p_levels: nodes.map(v => ({ id: v.id, available: v.inventoryItem?.tracked ? v.inventoryQuantity : null })) });
      variants += nodes.length; pages += 1;
    }, at.deadline);
  } finally {
    await rpc("finalize_channel_sync_run", { ...base, p_run: run, p_operation: `${run}:finalize`, p_expected: complete ? pages : null,
      p_authoritative: complete, p_abandon: !complete, p_provider_empty: complete && pages === 0 });
  }
  if (complete) await rpc("record_channel_stock", { ...base, p_levels: [], p_complete: true });
  return { variants, complete };
}
