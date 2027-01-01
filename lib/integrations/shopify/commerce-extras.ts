/**
 * The little more that some agents on a shop's connections need from Shopify, beside commerce-read.ts: the tracking numbers of sent
 * orders, what was asked for on a custom piece, the reason chosen for a return, what a listing has, and the address of each product's page. Asked for only while an agent
 * that needs it is on (lib/server/connection-agents/shopify-wanted.ts). While none is, nothing here runs and the usual reading is as it was.
 *
 * The only requests built here are the seven queries below. There is no mutation. None asks for a customer, a contact, an address, a
 * customer's note or a file's address.
 *
 * Field names checked on Shopify's own pages for version 2026-10 on 1 January 2027, not on a real shop. Each under
 * https://shopify.dev/docs/api/admin-graphql/2026-10/ : objects/Fulfillment (trackingInfo), objects/FulfillmentTrackingInfo, enums/FulfillmentStatus,
 * objects/LineItem (customAttributes), objects/Attribute, objects/Order (returns, returnStatus), enums/OrderReturnStatus, objects/Return, enums/ReturnStatus,
 * interfaces/ReturnLineItemType, objects/ReturnReasonDefinition, enums/ReturnReason, objects/FulfillmentLineItem, objects/Product (media, description, status, handle, onlineStoreUrl),
 * interfaces/Media, enums/MediaContentType, objects/ProductVariant, enums/ProductVariantInventoryPolicy.
 * One question may cost 1,000 points at most, so the page sizes stay well under it: https://shopify.dev/docs/apps/build/apis/graphql-admin/rate-limits
 */
import { plainHost } from "../meta-ads/adverts";
import { ProviderError } from "../providers/store";
import type { Query, Rpc, StoredRow } from "./commerce-read";

export type Extra = "tracking" | "custom" | "returns";
const RETURN_ORDERS = 3, LISTINGS = 50, MEDIA = 10, CHOICES = 250;

export const TRACKING_QUERY = "query ThreadfloTracking($ids: [ID!]!) { nodes(ids: $ids) { ... on Order { id fulfillments(first: 5) { status createdAt trackingInfo(first: 5) { number company } } } } }";
export const CUSTOM_QUERY = "query ThreadfloCustom($ids: [ID!]!) { nodes(ids: $ids) { ... on Order { id lineItems(first: 20) { nodes { id customAttributes { key value } } } } } }";
export const RETURNED_QUERY = "query ThreadfloReturned($ids: [ID!]!) { nodes(ids: $ids) { ... on Order { id returnStatus } } }";
/** Needs the permission read_returns. */
export const RETURNS_QUERY = `query ThreadfloReturns($ids: [ID!]!) { nodes(ids: $ids) { ... on Order { id returns(first: 5) { nodes { id status createdAt returnLineItems(first: 10) { nodes {
  id quantity returnReason returnReasonDefinition { handle name } ... on ReturnLineItem { fulfillmentLineItem { lineItem { id variant { id } } } } } } } } } } }`;
export const SOLD_OUT_QUERY = `query ThreadfloSoldOut($after: String) { productVariants(first: ${CHOICES}, after: $after) { pageInfo { hasNextPage endCursor } nodes { id inventoryQuantity inventoryPolicy inventoryItem { tracked } product { id } } } }`;
export const LISTINGS_QUERY = `query ThreadfloListings($after: String) { products(first: ${LISTINGS}, after: $after) { pageInfo { hasNextPage endCursor } nodes { id status description(truncateAt: 500) media(first: ${MEDIA}) { pageInfo { hasNextPage } nodes { mediaContentType } } } } }`;
/** Where each product's own page is. Shopify gives no address for a product that is not on the shop's website. */
export const PAGES_QUERY = "query ThreadfloProductPages($after: String) { products(first: 250, after: $after) { pageInfo { hasNextPage endCursor } nodes { id handle onlineStoreUrl } } }";

type Nodes<T> = { nodes: (T | null)[] };
const unreadable = () => new ProviderError("Shopify sent something Threadflo could not read. Nothing was changed.", "read_failed", 502);
async function byId<T extends { id: string }>(query: Query, text: string, ids: string[], size = 10): Promise<Map<string, T>> {
  const found = new Map<string, T>();
  for (let i = 0; i < ids.length; i += size) {
    const answer = await query<Nodes<T>>(text, { ids: ids.slice(i, i + size) });
    if (!Array.isArray(answer?.nodes)) throw unreadable();
    for (const node of answer.nodes) if (node?.id) found.set(node.id, node);
  }
  return found;
}

// --- What was asked for on a custom piece ---------------------------------------------------------------------------------------

export const MOST_ASKED = 10, MOST_LETTERS = 200;
const GAP = "…";
/** A box with one of these names is about a person or where to send, not about the piece. */
const ABOUT_A_PERSON = /e-?mail|phone|mobile|whats ?app|contact|address|\bpin ?code|post ?code|\bzip ?code/i;
/**
 * A customer's own words, without what could reach them: an e-mail address, a link, six or more digits in a row, or nine or more with
 * only spaces, dots, dashes or brackets between them. Shorter groups stay, because a date to embroider is written that way.
 */
export function plainWords(text: unknown): { text: string; cut: boolean } {
  const written = String(text ?? "").normalize("NFKC").replace(/[\p{C}\p{Z}]+/gu, " ").trim();
  const safe = written.replace(/\S+@\S+/g, GAP).replace(/(?:https?:\/\/|www\.)\S+/gi, GAP).replace(/\+?\p{Nd}(?:[\s().-]*\p{Nd}){8,}/gu, GAP).replace(/\p{Nd}{6,}/gu, GAP);
  const letters = [...safe], short = letters.length > MOST_LETTERS ? letters.slice(0, MOST_LETTERS - 1).join("").trimEnd() + GAP : safe;
  // The store counts as Postgres does, by character, and so does this.
  return { text: short, cut: short !== written };
}
export type Asked = { name: string; value: string };
/** What to keep of one line's attributes. Null: nothing was asked for, so the line is not custom. */
export function askedFor(attributes: { key: string; value: string | null }[]): { asked: Asked[]; cut: boolean } | null {
  // Apps keep their own data under names that start with an underscore.
  const own = (attributes ?? []).filter(one => typeof one?.key === "string" && one.key.trim() && !one.key.trim().startsWith("_") && String(one.value ?? "").trim());
  const fit = own.filter(one => !ABOUT_A_PERSON.test(one.key)), kept = fit.slice(0, MOST_ASKED).map(one => ({ name: plainWords(one.key), value: plainWords(one.value) })).filter(one => one.name.text && one.value.text);
  return kept.length ? { asked: kept.map(one => ({ name: one.name.text, value: one.value.text })), cut: own.length > kept.length || kept.some(one => one.name.cut || one.value.cut) } : null;
}

// --- The orders of one page -----------------------------------------------------------------------------------------------------

const SENT = ["FULFILLED", "PARTIALLY_FULFILLED"], NOT_SENT = ["CANCELLED", "ERROR", "FAILURE"];
export type Tracking = { number: string; company: string | null; at: string };
type Sent = { id: string; fulfillments: { status: string; createdAt: string; trackingInfo: { number: string | null; company: string | null }[] }[] };
export const trackingOf = (order: Sent | undefined): Tracking[] => {
  const found = new Map<string, Tracking>();
  for (const sent of order?.fulfillments ?? []) if (!NOT_SENT.includes(sent.status)) for (const one of sent.trackingInfo ?? []) {
    const number = String(one.number ?? "").replace(/\s+/g, " ").trim();
    if (number && number.length <= 60 && !number.includes("@") && !found.has(number)) found.set(number, { number, company: one.company?.trim().slice(0, 80) || null, at: sent.createdAt });
  }
  return [...found.values()].slice(0, 20);
};
const toSend = (row: StoredRow) => !row.cancelledAt && !["FULFILLED", "RESTOCKED"].includes(row.fulfilmentStatus) && row.lines.some(line => line.toSend > 0);

type ReturnNode = { id: string; status: string; createdAt: string; returnLineItems: Nodes<{ id: string; quantity: number; returnReason: string | null; returnReasonDefinition: { handle: string; name: string } | null; fulfillmentLineItem?: { lineItem: { id: string; variant: { id: string } | null } | null } | null }> };
/** Shopify's plain name for each of its older reasons, from enums/ReturnReason. */
const OLD_NAMES: Record<string, string> = { COLOR: "Color", DEFECTIVE: "Damaged or defective", NOT_AS_DESCRIBED: "Item not as described", OTHER: "Other", SIZE_TOO_LARGE: "Size was too large", SIZE_TOO_SMALL: "Size was too small", STYLE: "Style",
  UNKNOWN: "Unknown", UNWANTED: "Customer changed their mind", WRONG_ITEM: "Received the wrong item" };
/** Only returns the shop accepted. One that was only asked for, declined or called off is not a piece that came back. */
export const returnsOf = (order: { returns: Nodes<ReturnNode> } | undefined) => (order?.returns?.nodes ?? []).flatMap(one => one && ["OPEN", "CLOSED"].includes(one.status) ? (one.returnLineItems?.nodes ?? []).flatMap(line => {
  const item = line?.fulfillmentLineItem?.lineItem;
  if (!line?.id || !item || !(line.quantity > 0)) return [];
  const old = line.returnReason || "UNKNOWN", named = line.returnReasonDefinition;
  return [{ id: line.id, line: item.id, variant: item.variant?.id ?? null, reason: (named?.handle || old).slice(0, 80), name: (named?.name?.trim() || OLD_NAMES[old] || "Unknown").slice(0, 80), quantity: line.quantity, at: one.createdAt }];
}) : []);

/** What an owner has to put right stops the whole read, as it always did. Anything else about returns alone does not. */
const stops = (error: unknown) => ["disconnected", "reauthorise"].includes((error as ProviderError).code ?? "");

/** Called by readOrders for each page it stored. `failed`: returns could not be read, which never costs the shop its orders. */
export function orderExtras(query: Query, rpc: Rpc, want: ReadonlySet<Extra>, shop: { p_business: string; p_account: string; p_observed_at: string }) {
  const state = { returnsFailed: false };
  return { state,
    async before(rows: StoredRow[]) {
      if (!want.has("tracking")) return rows;
      const sent = rows.filter(row => SENT.includes(row.fulfilmentStatus)), found = await byId<Sent>(query, TRACKING_QUERY, sent.map(row => row.id));
      return rows.map(row => ({ ...row, tracking: trackingOf(found.get(row.id)) }));
    },
    async after(rows: StoredRow[]) {
      const open = want.has("custom") ? rows.filter(toSend) : [];
      if (open.length) {
        const found = await byId<{ id: string; lineItems: Nodes<{ id: string; customAttributes: { key: string; value: string | null }[] }> }>(query, CUSTOM_QUERY, open.map(row => row.id));
        await rpc("record_channel_custom_lines", { ...shop, p_orders: open.map(row => ({ id: row.id, lines: (found.get(row.id)?.lineItems?.nodes ?? []).flatMap(line => {
          const kept = line && row.lines.some(one => one.id === line.id && one.toSend > 0) ? askedFor(line.customAttributes) : null;
          return kept ? [{ id: line!.id, ...kept }] : [];
        }) })) });
      }
      if (!want.has("returns") || state.returnsFailed) return;
      try {
        const sent = rows.filter(row => row.fulfilmentStatus !== "UNFULFILLED").map(row => row.id);
        if (!sent.length) return;
        const states = await byId<{ id: string; returnStatus: string }>(query, RETURNED_QUERY, sent), back = sent.filter(id => (states.get(id)?.returnStatus ?? "NO_RETURN") !== "NO_RETURN");
        const found = await byId<{ id: string; returns: Nodes<ReturnNode> }>(query, RETURNS_QUERY, back, RETURN_ORDERS);
        await rpc("record_channel_return_reasons", { ...shop, p_orders: sent.map(id => ({ id, returns: returnsOf(found.get(id)) })) });
      } catch (error) { if (stops(error)) throw error; state.returnsFailed = true; }
    },
    /** After the last page: words on orders that left the list by their age go too. */
    async done() { if (want.has("custom")) await rpc("record_channel_custom_lines", { ...shop, p_orders: [] }); },
  };
}

// --- Listings -------------------------------------------------------------------------------------------------------------------

type Page<T> = { pageInfo: { hasNextPage: boolean; endCursor?: string | null }; nodes: T[] };
type Choice = { id: string; inventoryQuantity: number | null; inventoryPolicy: string; inventoryItem: { tracked: boolean } | null; product: { id: string } };
type Listing = { id: string; status: string; description: string; media: Page<{ mediaContentType: string }> };
export const soldOut = (one: Choice) => one.inventoryItem?.tracked === true && one.inventoryPolicy === "DENY" && typeof one.inventoryQuantity === "number" && one.inventoryQuantity <= 0;
export function listingRow(one: Listing, out: string[]) {
  const photos = one.media.nodes.filter(media => media.mediaContentType === "IMAGE").length;
  // Ten files were looked at. With more behind them, and a film among the ten, the photos were not all counted.
  return { id: one.id, status: one.status, photos: one.media.pageInfo.hasNextPage && photos < MEDIA ? null : photos, descriptionLength: [...(one.description ?? "").trim()].length, soldOut: out };
}
/** Every listing's facts. What was known stays until all of them arrived, so a broken read makes nothing disappear. False: time ran out. */
export async function readListings(query: Query, rpc: Rpc, at: { businessId: string; account: string; deadline: number; now?: number }, pages: <T>(read: (after: string | null) => Promise<Page<T>>, store: (nodes: T[]) => Promise<void>, deadline: number) => Promise<unknown>) {
  const base = { p_business: at.businessId, p_account: at.account, p_observed_at: new Date(at.now ?? Date.now()).toISOString() }, out = new Map<string, string[]>();
  if (await pages<Choice>(async after => (await query<{ productVariants: Page<Choice> }>(SOLD_OUT_QUERY, { after })).productVariants, async nodes => {
    for (const one of nodes) if (soldOut(one)) out.set(one.product.id, [...(out.get(one.product.id) ?? []), one.id]);
  }, at.deadline)) return false;
  if (await pages<Listing>(async after => (await query<{ products: Page<Listing> }>(LISTINGS_QUERY, { after })).products, async nodes => {
    if (nodes.length) await rpc("record_channel_listings", { ...base, p_complete: false, p_listings: nodes.map(one => listingRow(one, out.get(one.id) ?? [])) });
  }, at.deadline)) return false;
  await rpc("record_channel_listings", { ...base, p_listings: [], p_complete: true });
  return true;
}

/** Each product's page, for adverts that open one: its handle, and the website it is on without "www.". The same rule for a broken read. */
export async function readProductPages(query: Query, rpc: Rpc, at: Parameters<typeof readListings>[2], pages: Parameters<typeof readListings>[3]) {
  const base = { p_business: at.businessId, p_account: at.account, p_observed_at: new Date(at.now ?? Date.now()).toISOString() };
  if (await pages<{ id: string; handle: string; onlineStoreUrl: string | null }>(async after => (await query<{ products: Page<{ id: string; handle: string; onlineStoreUrl: string | null }> }>(PAGES_QUERY, { after })).products, async nodes => {
    const shown = nodes.flatMap(one => { try { return one.handle && one.onlineStoreUrl ? [{ id: one.id, handle: one.handle.toLowerCase(), host: plainHost(new URL(one.onlineStoreUrl).hostname) }] : []; } catch { return []; } });
    if (shown.length) await rpc("record_channel_product_pages", { ...base, p_complete: false, p_pages: shown });
  }, at.deadline)) return false;
  await rpc("record_channel_product_pages", { ...base, p_pages: [], p_complete: true });
  return true;
}
