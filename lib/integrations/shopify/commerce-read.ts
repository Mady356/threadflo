/**
 * Reads a connected shop's orders, products and stock into Threadflo's channel tables. Queries only: no mutation exists here.
 * Orders are evidence of what Shopify holds. Nothing here records a sale, reserves a piece or changes stock.
 * No query asks for a customer, contact, address or note. Shopify returns orders from the last 60 days.
 * Off unless THREADFLO_SHOPIFY_COMMERCE=1, because it needs migration 20261224060000.
 */
import { randomUUID } from "node:crypto";
import { ProviderError } from "../providers/store";
import { label } from "../../provider-normalizers/variant-mapping";
import type { HeldOrder } from "../../threadflo/order-check";
import { orderExtras, readListings, readProductPages, type Extra } from "./commerce-extras";
import type { ObservationInput } from "./variant-review";

export const shopifyCommerceEnabled = () => process.env.THREADFLO_SHOPIFY_COMMERCE === "1";
export type Query = <T>(query: string, variables: Record<string, unknown>) => Promise<T>;
export type Rpc = (name: string, args: Record<string, unknown>) => Promise<unknown>;

const LINES = 20, ORDERS = 10, VARIANTS = 100, NODES = 250;
const money = "{ shopMoney { amount currencyCode } }";
export const ORDERS_QUERY = `query ThreadfloOrders($after: String, $filter: String!) {
  orders(first: ${ORDERS}, after: $after, sortKey: UPDATED_AT, query: $filter) { pageInfo { hasNextPage endCursor } nodes {
    id name createdAt processedAt updatedAt cancelledAt test displayFinancialStatus displayFulfillmentStatus currencyCode paymentGatewayNames
    currentTotalPriceSet ${money} totalOutstandingSet ${money}
    lineItems(first: ${LINES}) { pageInfo { hasNextPage } nodes { id title variantTitle sku quantity currentQuantity unfulfilledQuantity variant { id } discountedTotalSet ${money} } }
  } }
}`;
export const VARIANTS_QUERY = `query ThreadfloVariants($after: String) {
  productVariants(first: ${VARIANTS}, after: $after) { pageInfo { hasNextPage endCursor } nodes {
    id sku inventoryQuantity selectedOptions { name value } inventoryItem { id tracked } product { id title status }
  } }
}`;
/** Whether orders named by id still exist. A deleted one comes back as null. */
export const STILL_THERE_QUERY = "query ThreadfloOrdersStillThere($ids: [ID!]!) { nodes(ids: $ids) { id } }";

type Page<T> = { pageInfo: { hasNextPage: boolean; endCursor?: string | null }; nodes: T[] };
type Money = { shopMoney: { amount: string; currencyCode: string } };
type OrderNode = {
  id: string; name: string; createdAt: string; processedAt: string | null; updatedAt: string; cancelledAt: string | null; test: boolean;
  displayFinancialStatus: string | null; displayFulfillmentStatus: string; currencyCode: string; paymentGatewayNames: string[];
  currentTotalPriceSet: Money; totalOutstandingSet: Money;
  lineItems: Page<{ id: string; title: string; variantTitle: string | null; sku: string | null; quantity: number; currentQuantity: number; unfulfilledQuantity: number; variant: { id: string } | null; discountedTotalSet: Money }>;
};
type VariantNode = {
  id: string; sku: string | null; inventoryQuantity: number | null; selectedOptions: { name: string; value: string }[];
  inventoryItem: { id: string; tracked: boolean } | null; product: { id: string; title: string; status: string };
};

const unreadable = () => new ProviderError("Shopify sent something Threadflo could not read. Nothing was changed.", "read_failed", 502);
const amount = (value: Money, currency: string) => {
  const { amount: text, currencyCode } = value.shopMoney;
  if (currencyCode !== currency || !/^-?\d{1,12}(\.\d{1,4})?$/.test(text)) throw unreadable();
  return text;
};
/** `part` of `whole` pieces of an amount, to the paisa. Shopify's price fields are decimal strings and stay strings, so no total passes through floating point. */
function share(text: string, part: number, whole: number) {
  if (part === whole || whole <= 0) return text;
  const [, sign, units, rest = ""] = /^(-?)(\d+)(?:\.(\d+))?$/.exec(text)!, all = BigInt(units + rest.padEnd(4, "0")) * BigInt(Math.max(part, 0)), of = BigInt(whole) * BigInt(100);
  const paise = ((all + of / BigInt(2)) / of).toString().padStart(3, "0");
  return `${sign}${paise.slice(0, -2)}.${paise.slice(-2)}`;
}
export function orderRow(o: OrderNode) {
  if (!o.id || !o.name || Number.isNaN(Date.parse(o.updatedAt))) throw unreadable();
  return {
    id: o.id, name: o.name, placedAt: o.processedAt ?? o.createdAt, updatedAt: o.updatedAt, cancelledAt: o.cancelledAt, isTest: o.test,
    financialStatus: o.displayFinancialStatus, fulfilmentStatus: o.displayFulfillmentStatus, currency: o.currencyCode,
    total: amount(o.currentTotalPriceSet, o.currencyCode), outstanding: amount(o.totalOutstandingSet, o.currencyCode), paymentMethods: o.paymentGatewayNames,
    // Shopify's line total and unsent count can still include pieces taken off the order, so both are cut down to what is left on it.
    lines: o.lineItems.nodes.map(l => ({
      id: l.id, title: l.title, option: l.variantTitle, sku: l.sku, variant: l.variant?.id ?? null, quantity: l.currentQuantity,
      toSend: Math.min(l.unfulfilledQuantity, l.currentQuantity), total: share(amount(l.discountedTotalSet, o.currencyCode), l.currentQuantity, l.quantity),
    })),
    linesComplete: !o.lineItems.pageInfo.hasNextPage,
  };
}
/** One order as it is handed to the store. `tracking` is there only while an agent that needs it is on (commerce-extras.ts). */
export type StoredRow = ReturnType<typeof orderRow> & { tracking?: { number: string; company: string | null; at: string }[] };
/** The same order as record_channel_orders would store it, for comparing with what is stored. */
export const asStored = (o: ReturnType<typeof orderRow>): HeldOrder => ({
  external_order_id: o.id, order_name: o.name, placed_at: o.placedAt, source_updated_at: o.updatedAt, cancelled_at: o.cancelledAt, gone_at: null, is_test: o.isTest,
  financial_status: o.financialStatus, fulfilment_status: o.fulfilmentStatus, currency: o.currency, total: o.total, outstanding: o.outstanding, payment_methods: o.paymentMethods, lines: o.lines, lines_complete: o.linesComplete,
});
export const variantRow = (v: VariantNode): ObservationInput => ({
  id: v.id, productId: v.product.id, inventoryItemId: v.inventoryItem?.id ?? null, productTitle: v.product.title,
  options: Object.fromEntries(v.selectedOptions.map(o => [label(o.name), o.value])), sku: v.sku,
});

/** Every page from `from` on. Null when that was all of them; otherwise time ran out, and the answer is where to carry on. */
async function eachPage<T>(read: (after: string | null) => Promise<Page<T>>, store: (nodes: T[]) => Promise<void>, deadline: number, from: string | null = null): Promise<{ next: string | null } | null> {
  const seen = new Set<string>();
  let after = from;
  for (;;) {
    if (Date.now() >= deadline) return { next: after };
    const page: Page<T> = await read(after);
    if (!page || !Array.isArray(page.nodes)) throw unreadable();
    await store(page.nodes);
    if (!page.pageInfo.hasNextPage) return null;
    // A cursor that is missing or repeats would loop for ever, or end early and look complete.
    const next = page.pageInfo.endCursor;
    if (!next || seen.has(next)) throw unreadable();
    seen.add(next); after = next;
  }
}

const OVERLAP_MS = 10 * 60_000, WINDOW_MS = 60 * 86_400_000;
/** Where a read of orders stopped for lack of time: the question it was asking and the page it had reached. */
export type OrdersLeft = { since: string; after: string };
/**
 * `since` is the newest order change a previous read stored. Orders come oldest change first, so a read that runs out of
 * time keeps what it stored and the next one carries on from the same page. Going back by time instead would read the same
 * orders again for ever after a change to thousands at once. The small overlap covers changes made during a finished read.
 * `want`: what the switched-on agents need beside the orders (commerce-extras.ts). Without it every question and every save is as it always was.
 * `sold`: the shop's items on orders that changed after `productsAt`, when its products were last asked for. One of them may be new.
 */
export async function readOrders(query: Query, rpc: Rpc, at: { businessId: string; account: string; since: string | null; left?: OrdersLeft | null; productsAt?: string; deadline: number; now?: number; want?: ReadonlySet<Extra> }) {
  const now = at.now ?? Date.now(), floor = now - WINDOW_MS, since = at.since ? Date.parse(at.since) - OVERLAP_MS : NaN;
  const observed = new Date(now).toISOString(), shop = { p_business: at.businessId, p_account: at.account };
  const from = at.left?.since ?? new Date(Number.isNaN(since) ? floor : Math.max(floor, since)).toISOString();
  const sold = new Set<string>(), more = at.want?.size ? orderExtras(query, rpc, at.want, { ...shop, p_observed_at: observed }) : null;
  let read = 0, upTo = at.since;
  const rest = await eachPage<OrderNode>(async after => (await query<{ orders: Page<OrderNode> }>(ORDERS_QUERY, { after, filter: `updated_at:>='${from}'` })).orders, async nodes => {
    if (!nodes.length) return;
    const rows: StoredRow[] = nodes.map(orderRow);
    await rpc("record_channel_orders", { ...shop, p_observed_at: observed, p_orders: more ? await more.before(rows) : rows });
    await more?.after(rows);
    read += nodes.length;
    for (const o of nodes) {
      if (!upTo || Date.parse(o.updatedAt) > Date.parse(upTo)) upTo = o.updatedAt;
      if (at.productsAt && Date.parse(o.updatedAt) > Date.parse(at.productsAt)) for (const line of o.lineItems.nodes) if (line.variant) sold.add(line.variant.id);
    }
  }, at.deadline, at.left?.after ?? null);
  const also = more ? { returnsFailed: more.state.returnsFailed } : {};
  if (rest) return { read, upTo, complete: false, left: rest.next ? { since: from, after: rest.next } : null, sold: [...sold], ...also };
  await more?.done();
  // An order that was deleted sends no change. The unsent ones this read did not bring are asked for by name.
  const quiet = await rpc("channel_orders_to_check", { ...shop, p_before: observed }) as string[] | null;
  for (let i = 0; quiet && i < quiet.length && Date.now() < at.deadline; i += NODES) {
    const ids = quiet.slice(i, i + NODES), { nodes } = await query<{ nodes: ({ id: string } | null)[] }>(STILL_THERE_QUERY, { ids });
    if (!Array.isArray(nodes) || nodes.length !== ids.length) throw unreadable();
    const there = new Set(nodes.flatMap(node => node?.id ?? []));
    await rpc("record_channel_orders_checked", { ...shop, p_checked_at: observed, p_there: ids.filter(id => there.has(id)), p_gone: ids.filter(id => !there.has(id)) });
  }
  return { read, upTo, complete: true, left: null, sold: [...sold], ...also };
}

/** Every order placed between two times, as Shopify has it now. Nothing is stored. One that changes while it is read comes twice, and the later copy counts. */
export async function ordersPlaced(query: Query, from: Date, to: Date, deadline: number) {
  const found = new Map<string, ReturnType<typeof orderRow>>();
  const rest = await eachPage<OrderNode>(async after => (await query<{ orders: Page<OrderNode> }>(ORDERS_QUERY, { after, filter: `processed_at:>='${from.toISOString()}' processed_at:<'${to.toISOString()}'` })).orders,
    async nodes => { for (const node of nodes) found.set(node.id, orderRow(node)); }, deadline);
  return { orders: [...found.values()], complete: rest === null };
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
        p_levels: nodes.map(v => ({ id: v.id, available: v.inventoryItem?.tracked ? v.inventoryQuantity : null, onSale: v.product.status !== "ARCHIVED" && v.product.status !== "DRAFT" })) });
      variants += nodes.length; pages += 1;
    }, at.deadline) === null;
  } finally {
    await rpc("finalize_channel_sync_run", { ...base, p_run: run, p_operation: `${run}:finalize`, p_expected: complete ? pages : null,
      p_authoritative: complete, p_abandon: !complete, p_provider_empty: complete && pages === 0 });
  }
  if (complete) await rpc("record_channel_stock", { ...base, p_levels: [], p_complete: true });
  return { variants, complete };
}

/** What each listing has, for the listing check. Asked for only while that is on. False: time ran out, and what was known stays. */
export const readListingFacts = (query: Query, rpc: Rpc, at: { businessId: string; account: string; deadline: number; now?: number }) => readListings(query, rpc, at, eachPage);
/** Where each product's page is, for adverts. Asked for only while that is on. */
export const readPages = (query: Query, rpc: Rpc, at: { businessId: string; account: string; deadline: number; now?: number }) => readProductPages(query, rpc, at, eachPage);
