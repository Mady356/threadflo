/**
 * Shopify (read-only) for merchants. Threadflo asks for read_* scopes only and refuses any other grant.
 * The only write call is DELETE api_permissions/current, which removes Threadflo's own access on disconnect.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { readCatalogue, readListingFacts, readOrders, readPages, shopifyCommerceEnabled, type OrdersLeft, type Rpc } from "../shopify/commerce-read";
import { ProviderError, beginState, deleteRow, finishState, loadRow, open, patchRow, publicConnection, quietRows, saveRow, seal, storageReady, type Row } from "./store";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { wantedFromShopify } from "@/lib/server/connection-agents/shopify-wanted";

export const SHOPIFY_VERSION = "2026-10";
export const SHOP_DOMAIN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.myshopify\.com$/;
/** The read permissions asked for at sign-in. The Connect Shopify screen says exactly what is read with them: the shop and two counts (SHOP_QUERY), and with THREADFLO_SHOPIFY_COMMERCE its orders, products and stock too. */
export const SHOPIFY_SCOPES = ["read_products", "read_orders", "read_locations", "read_inventory"];
const CALLBACK_TTL_MS = 90_000;
/** After these, reading again cannot help. Only signing in can. */
const REFUSED = "Shopify no longer accepts this connection. Connect again.", EXPIRED = "Shopify access has expired. Connect again.";
const DOWN = "Shopify did not answer. Try again in a few minutes.";
/** Something only Threadflo can put right, so the owner is not sent round in circles. */
const ours = () => new ProviderError("Shopify is not letting Threadflo read this yet. This is for Threadflo to fix, not you. Please tell us.", "access_denied", 403);
/** A question Shopify never answers must end. Nobody is watching when the timer asks. */
const ANSWER_MS = 30_000;
const unanswered = () => { throw new ProviderError(DOWN, "read_failed", 502); };
export const signInEnded = (row: { last_error: string | null }) => row.last_error === REFUSED || row.last_error === EXPIRED;
type Fetch = typeof fetch;

export function shopifyConfig() {
  const clientId = process.env.SHOPIFY_CLIENT_ID?.trim() ?? "";
  const clientSecret = process.env.SHOPIFY_CLIENT_SECRET?.trim() ?? "";
  const redirectUri = process.env.SHOPIFY_REDIRECT_URI?.trim() ?? "";
  return { clientId, clientSecret, redirectUri, configured: Boolean(clientId && clientSecret && redirectUri) && storageReady() };
}
function requireConfig() {
  const c = shopifyConfig();
  if (!c.configured) throw new ProviderError("Shopify is not set up in Threadflo yet", "not_configured", 503);
  return c;
}
/** Accepts "example", "example.myshopify.com" or a pasted admin URL; returns the canonical shop domain. */
export function normaliseShop(input: string) {
  let value = input.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  const admin = /^admin\.shopify\.com$/.test(value) ? input.trim().toLowerCase().match(/\/store\/([a-z0-9-]+)/)?.[1] : null;
  if (admin) value = admin;
  if (value && !value.includes(".")) value += ".myshopify.com";
  if (!SHOP_DOMAIN.test(value)) throw new ProviderError("Enter your store address, like your-store.myshopify.com", "shop_invalid", 400);
  return value;
}
/** Throws unless every granted scope is a read scope and the ones the screens rely on are present. */
export function assertReadOnlyScopes(value: unknown) {
  const scopes = typeof value === "string" ? value.split(",").map((s) => s.trim()).filter(Boolean) : [];
  if (!scopes.length) throw new ProviderError("Shopify did not confirm what it granted", "scope_missing", 403);
  if (scopes.some((s) => !/^read_[a-z0-9_]+$/.test(s))) throw new ProviderError("Threadflo only accepts read access to Shopify", "extra_permissions", 403);
  if (!scopes.includes("read_products")) throw new ProviderError("Allow Threadflo to read your products to connect", "scope_missing", 403);
  return [...new Set(scopes)];
}
/** Shopify signs the callback query with the app secret; the shop must be the one this sign-in started with. */
export function verifyCallback(query: URLSearchParams, shop: string, secret: string, now = Date.now()) {
  const refused = () => new ProviderError("Shopify sign-in could not be verified. Try again.", "invalid_callback", 400);
  const keys = [...query.keys()], supplied = query.get("hmac") ?? "", timestamp = query.get("timestamp") ?? "";
  if (new Set(keys).size !== keys.length || query.get("shop") !== shop || !query.get("code") || !/^\d{10}$/.test(timestamp) ||
      Math.abs(now - Number(timestamp) * 1000) > CALLBACK_TTL_MS || !/^[0-9a-f]{64}$/i.test(supplied)) throw refused();
  const rest = new URLSearchParams(query); rest.delete("hmac"); rest.delete("signature");
  const message = new URLSearchParams([...rest.entries()].sort(([a], [b]) => a.localeCompare(b))).toString().replaceAll("+", "%20");
  const expected = createHmac("sha256", secret).update(message).digest();
  if (!timingSafeEqual(expected, Buffer.from(supplied, "hex"))) throw refused();
}

export async function beginConnect(businessId: string, userId: string, shopInput: string) {
  const c = requireConfig();
  const shop = normaliseShop(shopInput);
  const state = await beginState("shopify", businessId, userId, shop);
  const params = new URLSearchParams({ client_id: c.clientId, scope: SHOPIFY_SCOPES.join(","), state, redirect_uri: c.redirectUri });
  return `https://${shop}/admin/oauth/authorize?${params}`;
}

async function tokenRequest(shop: string, params: Record<string, string | number>, http: Fetch) {
  const c = requireConfig();
  const res = await http(`https://${shop}/admin/oauth/access_token`, { method: "POST", cache: "no-store", signal: AbortSignal.timeout(ANSWER_MS),
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ client_id: c.clientId, client_secret: c.clientSecret, ...params }) });
  const body = (await res.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; scope?: string; expires_in?: number; refresh_token_expires_in?: number; error?: string };
  // Shopify answers 401 invalid_grant for a sign-in that is over. invalid_client is Threadflo's own key, and a shop that is frozen,
  // locked or busy has other numbers: signing in again would help with none of those.
  const over = [400, 401].includes(res.status) && body.error !== "invalid_client";
  if (!res.ok || typeof body.access_token !== "string") throw new ProviderError(`Shopify sign-in failed (${res.status})`, over ? "exchange_refused" : "exchange_failed", 502);
  return body;
}
const THROTTLE_WAITS_MS = [2_000, 5_000, 10_000];
async function admin<T>(shop: string, token: string, query: string, http: Fetch, variables?: Record<string, unknown>, attempt = 0): Promise<T> {
  const res = await http(`https://${shop}/admin/api/${SHOPIFY_VERSION}/graphql.json`, { method: "POST", cache: "no-store", signal: AbortSignal.timeout(ANSWER_MS),
    headers: { "content-type": "application/json", accept: "application/json", "x-shopify-access-token": token }, body: JSON.stringify({ query, variables }) }).catch(unanswered);
  if (res.status === 401) throw new ProviderError(REFUSED, "reauthorise", 401);
  // Shopify answers 403 when the call comes from an internet address that is not on the app's list (shopify/README.md).
  if (res.status === 403) throw ours();
  const body = (await res.json().catch(() => null)) as { data?: T; errors?: unknown } | null;
  const errors = Array.isArray(body?.errors) ? body.errors as { message?: string; extensions?: { code?: string } }[] : [];
  // Since 10 December 2026 a new Shopify app reads no order until "Protected customer data access" is turned on in its own
  // settings, although it never asks for a customer.
  if (errors.some(e => e?.extensions?.code === "ACCESS_DENIED" || /not approved to access/i.test(e?.message ?? ""))) throw ours();
  // Shopify limits how fast one shop is read. Reads are safe to repeat, so wait and ask again.
  const throttled = res.status === 429 || errors.some(e => e?.extensions?.code === "THROTTLED");
  if (throttled && attempt < THROTTLE_WAITS_MS.length) {
    await new Promise(done => setTimeout(done, THROTTLE_WAITS_MS[attempt]));
    return admin<T>(shop, token, query, http, variables, attempt + 1);
  }
  if (res.status >= 500) throw new ProviderError(DOWN, "read_failed", 502);
  if (!res.ok || !body?.data || body.errors) throw new ProviderError(`Shopify could not be read (${res.status})`, "read_failed", 502);
  return body.data;
}
const SHOP_QUERY = "query ThreadfloConnectionCheck { shop { name myshopifyDomain currencyCode } productsCount { count } locations(first: 50) { nodes { id } } }";
type ShopRead = { shop: { name: string; myshopifyDomain: string; currencyCode: string }; productsCount: { count: number } | null; locations: { nodes: { id: string }[] } };

export async function completeConnect(input: { query: URLSearchParams; businessId: string; userId: string }, http: Fetch = fetch) {
  const c = requireConfig();
  const shop = await finishState("shopify", input.query.get("state"), { businessId: input.businessId, userId: input.userId });
  if (!SHOP_DOMAIN.test(shop)) throw new ProviderError("The sign-in expired. Try again.", "oauth_state_invalid", 400);
  verifyCallback(input.query, shop, c.clientSecret);
  const token = await tokenRequest(shop, { code: input.query.get("code")!, expiring: 1 }, http);
  const scopes = assertReadOnlyScopes(token.scope);
  const read = await admin<ShopRead>(shop, token.access_token!, SHOP_QUERY, http);
  // The token must belong to the shop the owner typed, not another store.
  if (read.shop.myshopifyDomain !== shop) throw new ProviderError("Shopify answered for a different store. Try again.", "shop_mismatch", 403);
  const now = Date.now(), before = await loadRow(input.businessId, "shopify");
  await saveRow({
    business_id: input.businessId, provider: "shopify", connected_by: input.userId, account_id: shop, account_name: read.shop.name,
    access_ciphertext: seal(token.access_token!), refresh_ciphertext: token.refresh_token ? seal(token.refresh_token) : null,
    access_expires_at: token.expires_in ? new Date(now + token.expires_in * 1000).toISOString() : null,
    refresh_expires_at: token.refresh_token_expires_in ? new Date(now + token.refresh_token_expires_in * 1000).toISOString() : null,
    granted_scope: scopes, last_read_at: new Date(now).toISOString(),
    // Signing in to the same shop again: its orders are still here, so what is known about them stays.
    last_read_summary: { ...(before?.account_id === shop ? before.last_read_summary : {}), ...summarise(read) }, last_error: null, created_at: new Date(now).toISOString(),
  });
}
const summarise = (read: ShopRead) => ({ products: read.productsCount?.count ?? null, locations: read.locations.nodes.length, currency: read.shop.currencyCode });

/** A usable access token, refreshed first when Shopify issued an expiring one. */
async function freshToken(row: Row, http: Fetch) {
  if (!row.access_expires_at || Date.parse(row.access_expires_at) - Date.now() > 60_000) return open(row.access_ciphertext);
  if (!row.refresh_ciphertext || (row.refresh_expires_at && Date.parse(row.refresh_expires_at) <= Date.now()))
    throw new ProviderError(EXPIRED, "reauthorise", 401);
  let token: Awaited<ReturnType<typeof tokenRequest>>;
  try { token = await tokenRequest(row.account_id, { grant_type: "refresh_token", refresh_token: open(row.refresh_ciphertext) }, http); }
  catch (error) {
    // Two reads can renew at once, and Shopify retires the older key when the newer one is used. Then the newer one is already here.
    const latest = await loadRow(row.business_id, "shopify");
    if (latest?.account_id === row.account_id && latest.access_ciphertext !== row.access_ciphertext) return open(latest.access_ciphertext);
    // An access token lasts an hour, so an app the owner removed in Shopify is noticed here first.
    throw (error as ProviderError).code === "exchange_refused" ? new ProviderError(REFUSED, "reauthorise", 401) : new ProviderError(DOWN, "read_failed", 502);
  }
  assertReadOnlyScopes(token.scope ?? row.granted_scope.join(","));
  const now = Date.now();
  await patchRow(row.business_id, "shopify", {
    access_ciphertext: seal(token.access_token!), refresh_ciphertext: token.refresh_token ? seal(token.refresh_token) : row.refresh_ciphertext,
    access_expires_at: token.expires_in ? new Date(now + token.expires_in * 1000).toISOString() : null,
    refresh_expires_at: token.refresh_token_expires_in ? new Date(now + token.refresh_token_expires_in * 1000).toISOString() : row.refresh_expires_at,
  }, row);
  return token.access_token!;
}

export async function status(businessId: string, userId?: string) {
  const c = shopifyConfig();
  if (!c.configured) return { configured: false as const };
  const row = await loadRow(businessId, "shopify");
  return { configured: true as const, connection: row ? { ...publicConnection(row, userId), needsSignIn: signInEnded(row) } : null };
}
const disconnected = () => new ProviderError("This shop was disconnected while it was being read.", "disconnected", 409);
const rpc: Rpc = async (name, args) => {
  const { data, error } = await createSupabaseAdminClient().rpc(name, args);
  if (error?.message?.includes("channel_not_connected")) throw disconnected();
  if (error) throw new ProviderError("Could not save what Shopify sent. Try again.", "storage_error", 500);
  return data;
};
type LastRead = { ordersUpTo?: string | null; ordersComplete?: boolean; /** Where the last read stopped for lack of time. */ ordersLeft?: OrdersLeft | null;
  /** When orders last arrived, and whether the newest try for them failed. */ ordersReadAt?: string | null; ordersFailed?: boolean; variants?: number; catalogueComplete?: boolean;
  /** When products and stock were last asked for, whether or not they all came. */ catalogueAskedAt?: string;
  /** What was read beside the orders for the agents that are on, as "custom+tracking", and whether the last try for returns failed. */ also?: string; returnsFailed?: boolean;
  /** The same for what each listing has. */ listingsAskedAt?: string; listingsFailed?: boolean;
  /** And for where each product's page is. */ pagesAskedAt?: string; pagesFailed?: boolean };
const READ_BUDGET_MS = 200_000, LISTINGS_NEED_MS = 30_000;
/**
 * Orders come by what changed, so an order read before an agent was switched on would never bring what that agent needs. The first
 * read after it goes through the last 60 days once more. Returns that Shopify would not give are tried for all of them once a day, not each time.
 */
function beside(want: Awaited<ReturnType<typeof wantedFromShopify>>, previous: LastRead, whole: boolean) {
  const had = (previous.also ?? "").split("+"), missing = [...want.orders].filter(one => !had.includes(one)), again = missing.some(one => one !== "returns" || !previous.returnsFailed || whole);
  return { again, after: (returnsFailed: boolean): Pick<LastRead, "also" | "returnsFailed"> => {
    if (!want.orders.size && previous.also === undefined) return {};
    const returns = want.orders.has("returns"), short = returns && (returnsFailed || (!again && !had.includes("returns")));
    return { also: want.orders.size ? [...want.orders].filter(one => one !== "returns" || !short).sort().join("+") : undefined, returnsFailed: short || undefined };
  } };
}

/**
 * One live, read-only pass over the store. Records when it worked, or why it did not. `what`: orders alone take a few questions, and
 * products and stock can take minutes. They are read all the same when they never were, or when an order holds a product nobody has
 * seen yet: without them that order could not be matched.
 */
export async function readNow(businessId: string, http: Fetch = fetch, save: Rpc = rpc, what: "all" | "orders" = "all") {
  requireConfig();
  const row = await loadRow(businessId, "shopify");
  if (!row) throw new ProviderError("Connect Shopify first", "not_connected", 409);
  /** The sign-in this read began with. A read can take minutes, and the owner may disconnect or change shop meanwhile. */
  const still = async () => {
    const now = await loadRow(businessId, "shopify");
    if (now?.account_id !== row.account_id || now.created_at !== row.created_at) throw disconnected();
    return now;
  };
  const patch = (change: Partial<Row>) => patchRow(businessId, "shopify", change, row);
  const previous = (row.last_read_summary ?? {}) as LastRead;
  const productsAt = previous.catalogueAskedAt;
  let ordersArrived = false, problem: string | null = null;
  try {
    const read = await admin<ShopRead>(row.account_id, await freshToken(row, http), SHOP_QUERY, http);
    let summary: ReturnType<typeof summarise> & LastRead = summarise(read);
    if (shopifyCommerceEnabled()) {
      const started = Date.now(), at = { businessId, account: row.account_id };
      const query = async <T,>(text: string, variables: Record<string, unknown>) => admin<T>(row.account_id, await freshToken(await still(), http), text, http, variables);
      // Orders first: they are what staff wait for. Half the time each, so a large catalogue cannot starve them.
      // An owner can allow products and not orders. Read what was allowed; never report the rest as read.
      const allowed = row.granted_scope.includes("read_orders");
      const want = await wantedFromShopify(businessId, row.granted_scope), more = beside(want, previous, what === "all");
      if (want.customGone && previous.also?.split("+").includes("custom")) await save("forget_channel_custom_lines", { p_business: businessId });
      const orders = allowed
        ? await readOrders(query, save, { ...at, since: more.again ? null : previous.ordersUpTo ?? null, left: more.again ? null : previous.ordersLeft, productsAt, deadline: started + READ_BUDGET_MS / 2, ...(want.orders.size && { want: want.orders }) })
        : { upTo: null, complete: false, left: null, sold: [] };
      // One row comes back for each item a product read has brought.
      const known = what === "orders" && orders.sold.length ? await save("channel_matches", { p_business: businessId, p_account: row.account_id, p_variants: orders.sold }) : null;
      const all = what === "all" || !productsAt || (Array.isArray(known) && known.length < orders.sold.length);
      summary = { ...summary, ordersUpTo: orders.upTo, ordersComplete: orders.complete, ordersLeft: orders.left, ordersReadAt: allowed ? new Date(started).toISOString() : null, ordersFailed: false,
        ...(allowed && more.after("returnsFailed" in orders && orders.returnsFailed === true)) };
      ordersArrived = true;
      if (all) summary.catalogueAskedAt = new Date(started).toISOString();
      await patch({ last_read_summary: { ...previous, ...summary } });
      if (!all) {
        // Products were not asked for. What is known of them stays, and so does a problem that was about them.
        summary = { ...previous, ...summary }; problem = previous.ordersFailed ? null : row.last_error;
      } else if (row.granted_scope.includes("read_inventory")) {
        const catalogue = await readCatalogue(query, save, { ...at, deadline: started + READ_BUDGET_MS });
        summary = { ...summary, variants: catalogue.variants, catalogueComplete: catalogue.complete };
      }
      // Once a day, with the products, or as soon as there is time for it after the listing check was switched on.
      const asked = previous.listingsAskedAt, failed = (error: unknown) => { if (["disconnected", "reauthorise"].includes((error as ProviderError).code)) throw error; return false; };
      if (!want.listings) { if (asked) summary = { ...summary, listingsAskedAt: undefined, listingsFailed: undefined }; }
      else if (all || !asked) {
        const now = Date.now(), time = now < started + READ_BUDGET_MS - LISTINGS_NEED_MS;
        const came = time && await readListingFacts(query, save, { ...at, deadline: started + READ_BUDGET_MS }).catch(failed);
        summary = { ...summary, listingsAskedAt: time ? new Date(now).toISOString() : undefined, listingsFailed: time && !came ? true : undefined };
      }
      if (!want.pages) { if (previous.pagesAskedAt) summary = { ...summary, pagesAskedAt: undefined, pagesFailed: undefined }; }
      else if (all || !previous.pagesAskedAt) {
        const now = Date.now(), time = now < started + READ_BUDGET_MS - LISTINGS_NEED_MS;
        const came = time && await readPages(query, save, { ...at, deadline: started + READ_BUDGET_MS }).catch(failed);
        summary = { ...summary, pagesAskedAt: time ? new Date(now).toISOString() : undefined, pagesFailed: time && !came ? true : undefined };
      }
    }
    await patch({ account_name: read.shop.name, last_read_at: new Date().toISOString(), last_read_summary: summary, last_error: problem });
    return { ok: true as const };
  } catch (error) {
    if ((error as ProviderError).code === "disconnected") throw error;
    const message = error instanceof ProviderError ? error.message : "Shopify could not be read";
    // Orders can be up to date although products failed after them, so Sales is told about orders alone. Where they fail, the next
    // read goes by time again, in case the page to carry on from is what Shopify would not answer.
    const orders = shopifyCommerceEnabled() && !ordersArrived ? { last_read_summary: { ...previous, ordersFailed: true, ordersLeft: null } } : {};
    await patch({ last_error: message, ...orders });
    throw error;
  }
}
const QUIET_MS = 10 * 60_000, HOUR_MS = 3_600_000, DAY_MS = 24 * HOUR_MS;
/**
 * The timer's turn: the orders of every connected shop, and once a day its products and stock too, or after an hour when they failed. The
 * shop left alone the longest goes first, so one that is slow or failing cannot keep the others waiting. One a person has just read or
 * connected is passed over, and so is one whose sign-in ended, which only its owner can put right. No new shop is begun after `until`.
 */
export async function readDue(until: number, http: Fetch = fetch, save: Rpc = rpc) {
  const done = { read: 0, failed: 0, left: 0 };
  if (!shopifyCommerceEnabled() || !shopifyConfig().configured) return done;
  const due = (await quietRows("shopify", new Date(Date.now() - QUIET_MS).toISOString())).filter(row => row.granted_scope.includes("read_orders") && !signInEnded(row));
  for (const [i, row] of due.entries()) {
    if (Date.now() >= until) { done.left = due.length - i; break; }
    const { catalogueAskedAt: asked, ordersFailed } = (row.last_read_summary ?? {}) as LastRead, all = !asked || Date.now() - Date.parse(asked) >= (row.last_error && !ordersFailed ? HOUR_MS : DAY_MS);
    try { await readNow(row.business_id, http, save, all ? "all" : "orders"); done.read += 1; }
    catch { done.failed += 1; /* readNow has written why on the shop's own page. */ }
    // Each product read is staged page by page before it counts, and the pages stay. Days later their contents are only weight.
    if (all) await createSupabaseAdminClient().from("channel_sync_pages").update({ payload: null }).eq("business_id", row.business_id).lt("observed_at", new Date(Date.now() - 2 * DAY_MS).toISOString()).not("payload", "is", null);
  }
  return done;
}
/** Removes Threadflo's access at Shopify (best effort) and deletes the stored tokens either way. */
export async function disconnect(businessId: string, http: Fetch = fetch, save: Rpc = rpc) {
  const row = await loadRow(businessId, "shopify");
  if (!row) return { revokedAtProvider: false };
  let revokedAtProvider = false;
  try {
    const res = await http(`https://${row.account_id}/admin/api/${SHOPIFY_VERSION}/api_permissions/current.json`, { method: "DELETE", cache: "no-store",
      headers: { "x-shopify-access-token": await freshToken(row, http) } });
    revokedAtProvider = res.ok;
  } catch { /* the token may already be invalid; deleting our copy below still ends the connection */ }
  // Orders and stock go with the connection, in one step, including any left from a shop connected before this one. A read still
  // running is refused from then on. The product list and confirmed matches stay, for a later reconnect.
  if (shopifyCommerceEnabled()) await save("forget_channel", { p_business: businessId }).catch(() => { throw new ProviderError("Could not remove this shop's orders. Try again.", "storage_error", 500); });
  else await deleteRow(businessId, "shopify");
  await (await import("@/lib/online-agent/owner")).forgetAgent(businessId);
  await (await import("@/lib/online-agent/asks-server")).forgetAsks(businessId);
  return { revokedAtProvider };
}
/** Questions to the connected store for the rest of the app. Reading only: anything but a query is refused, and the token stays in this file. */
export async function storeReader(businessId: string, http: Fetch = fetch) {
  requireConfig();
  const row = await loadRow(businessId, "shopify");
  if (!row) throw new ProviderError("Connect Shopify first", "not_connected", 409);
  return { shop: row.account_id, name: row.account_name, scopes: row.granted_scope, query: async <T>(text: string, variables: Record<string, unknown> = {}): Promise<T> => {
    if (!/^query\s/.test(text) || /\bmutation\b/i.test(text)) throw new ProviderError("Threadflo only reads from Shopify", "read_only", 500);
    return admin<T>(row.account_id, await freshToken((await loadRow(businessId, "shopify")) ?? row, http), text, http, variables);
  } };
}
