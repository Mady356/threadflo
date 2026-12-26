/** "Read again now" and disconnect for Shopify, end to end with a made-up shop and an in-memory connection row. No network, no database. */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

Object.assign(process.env, {
  NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:59999", NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon", SUPABASE_SERVICE_ROLE_KEY: "service",
  PROVIDER_TOKEN_ENCRYPTION_KEY: randomBytes(32).toString("hex"), SHOPIFY_CLIENT_ID: "id", SHOPIFY_CLIENT_SECRET: "secret",
  SHOPIFY_REDIRECT_URI: "http://localhost:3000/api/integrations/shopify/callback",
});
const { readNow, disconnect, status } = await import("../lib/integrations/providers/shopify");
const { open, seal } = await import("../lib/integrations/providers/store");

const business = "00000000-0000-4000-8000-000000000001", shop = "example-caps.myshopify.com";
let row: any = null, signIns = 0; const deleted: string[] = [];
globalThis.fetch = (async (input: any, init: any = {}) => {
  const url = new URL(String(input)), table = url.pathname.split("/").pop()!;
  assert.equal(url.port, "59999", "nothing but the made-up database is called");
  // A change that names a sign-in touches that one only, as in the database.
  if (init.method === "PATCH" && row && ["account_id", "created_at"].every(key => !url.searchParams.has(key) || url.searchParams.get(key) === "eq." + row[key])) Object.assign(row, JSON.parse(init.body));
  if (init.method === "DELETE") { assert.equal(url.searchParams.get("business_id"), `eq.${business}`); deleted.push(table); }
  return new Response(init.method === "GET" || !init.method ? JSON.stringify(row ? [row] : []) : null, { status: init.method && init.method !== "GET" ? 204 : 200, headers: { "content-type": "application/json" } });
}) as typeof fetch;
const connect = (scopes: string[]) => { row = { business_id: business, provider: "shopify", account_id: shop, access_ciphertext: seal("token"), refresh_ciphertext: null, access_expires_at: null, refresh_expires_at: null, granted_scope: scopes, last_read_at: null, last_read_summary: null, last_error: null, created_at: `2026-12-24T10:00:${String(++signIns).padStart(2, "0")}+00:00` }; };

const none = { pageInfo: { hasNextPage: false }, nodes: [] };
const money = { shopMoney: { amount: "10.00", currencyCode: "INR" } }, updatedAt = new Date(Date.now() - 60_000).toISOString();
const order = { id: "o1", name: "#1", createdAt: updatedAt, processedAt: updatedAt, updatedAt, cancelledAt: null, test: false, displayFinancialStatus: "PAID", displayFulfillmentStatus: "UNFULFILLED", currencyCode: "INR",
  paymentGatewayNames: [], currentTotalPriceSet: money, totalOutstandingSet: money, lineItems: none };
let asked: string[] = [], filters: string[] = [], limitOnce = false, failVariants = false, failOrders = false, signedOut = false, blocked = false, denied = false, renew: number | [number, string] = 200, during: (() => void) | null = null, more = false;
const http = (async (url: any, init: any) => {
  if (init.method === "DELETE") return new Response(null, { status: 200 });
  if (String(url).endsWith("/access_token")) { const [code, error] = Array.isArray(renew) ? renew : [renew, "invalid_grant"]; return Response.json(code === 200 ? { access_token: "token", scope: all.join(","), expires_in: 3600 } : { error }, { status: code }); }
  const { query, variables } = JSON.parse(init.body), name = /query (\w+)/.exec(query)![1];
  assert.equal(init.headers["x-shopify-access-token"], "token");
  if (limitOnce) { limitOnce = false; return Response.json({ errors: [{ message: "Throttled", extensions: { code: "THROTTLED" } }] }); }
  asked.push(name);
  if (signedOut) return new Response("{}", { status: 401 });
  if (blocked) return new Response("{}", { status: 403 });
  if (variables?.filter) filters.push(variables.filter);
  // Exactly what Shopify documents for an app without "protected customer data access": a good answer with an error inside.
  if (name === "ThreadfloOrders" && denied) return Response.json({ data: { orders: null }, errors: [{ message: "This app is not approved to access the Order object. See https://shopify.dev/docs/apps/launch/protected-customer-data for more details.", path: ["orders"], extensions: { code: "ACCESS_DENIED" } }] });
  if (name === "ThreadfloOrders" && failOrders) return new Response("{}", { status: 500 });
  if (name === "ThreadfloVariants" && failVariants) return new Response("{}", { status: 500 });
  if (name === "ThreadfloOrders" && during) { const happen = during; during = null; happen(); }
  if (name === "ThreadfloOrders") cursors.push(variables.after);
  return Response.json({ data: name === "ThreadfloOrders" ? { orders: { ...none, nodes: [order], ...(more && { pageInfo: { hasNextPage: true, endCursor: "page-" + cursors.length } }) } } : name === "ThreadfloVariants" ? { productVariants: none }
    : { shop: { name: "Example caps", myshopifyDomain: shop, currencyCode: "INR" }, productsCount: { count: 0 }, locations: { nodes: [] } } });
}) as typeof fetch;
let saved: string[] = [], cursors: (string | null)[] = [];
let seen: string[] = [];
const save = async (name: string, args: any) => { saved.push(name); return name === "channel_orders_to_check" ? [] : name === "channel_matches" ? args.p_variants.filter((id: string) => seen.includes(id)).map((variant: string) => ({ variant })) : 1; };
const reset = () => { asked = []; filters = []; saved = []; cursors = []; };
const all = ["read_products", "read_orders", "read_locations", "read_inventory"];

// Off by default: exactly what production does today, and no new table is touched, on read or on disconnect.
connect(all); await readNow(business, http, save);
assert.deepEqual([asked, saved], [["ThreadfloConnectionCheck"], []]);
await disconnect(business, http); assert.deepEqual(deleted, ["provider_connections"]);

process.env.THREADFLO_SHOPIFY_COMMERCE = "1";
reset(); connect(all); await readNow(business, http, save);
assert.deepEqual(asked, ["ThreadfloConnectionCheck", "ThreadfloOrders", "ThreadfloVariants"]);
assert.ok(saved.includes("record_channel_orders") && saved.includes("finalize_channel_sync_run"));
assert.deepEqual([row.last_read_summary.ordersUpTo, row.last_read_summary.ordersComplete, row.last_read_summary.catalogueComplete, row.last_error], [updatedAt, true, true, null]);

// Someone who waits for orders gets them without waiting for every product, once the products have been asked for at all.
reset(); await readNow(business, http, save, "orders"); assert.deepEqual([asked, row.last_read_summary.catalogueComplete, row.last_read_summary.ordersComplete], [["ThreadfloConnectionCheck", "ThreadfloOrders"], true, true]);
reset(); connect(all); await readNow(business, http, save, "orders"); assert.deepEqual(asked, ["ThreadfloConnectionCheck", "ThreadfloOrders", "ThreadfloVariants"], "a new shop's orders could not be matched without its products");
// A product nobody has seen is on a new order: the products come along, once. Until then it could not be matched.
const sells = (id: string) => ({ ...none, nodes: [{ id: "l1", title: "Trail Cap", variantTitle: null, sku: null, quantity: 1, currentQuantity: 1, unfulfilledQuantity: 1, variant: { id }, discountedTotalSet: money }] }), asks = async () => { asked = []; await readNow(business, http, save, "orders"); return asked.includes("ThreadfloVariants"); };
const early = new Date(Date.now() - 3_600_000).toISOString(); (order as any).lineItems = sells("v-new"); row.last_read_summary.catalogueAskedAt = early; assert.deepEqual([await asks(), row.last_read_summary.catalogueAskedAt > early, await asks()], [true, true, false], "the same order read again does not ask again");
row.last_read_summary.catalogueAskedAt = early; seen = ["v-new"]; assert.equal(await asks(), false, "a product that is known"); (order as any).lineItems = none; seen = [];

// Products fail after orders arrived: the error shows, the last good time stays, and orders carry on from where they got to.
reset(); connect(all); failVariants = true;
await assert.rejects(readNow(business, http, save)); failVariants = false;
assert.equal(row.last_read_at, null); assert.ok(row.last_error); assert.equal(row.last_read_summary.ordersFailed, false, "the orders did arrive"); assert.ok(row.last_read_summary.ordersReadAt); assert.equal(row.last_read_summary.ordersUpTo, updatedAt);
reset(); await readNow(business, http, save);
assert.equal(filters[0], `updated_at:>='${new Date(Date.parse(updatedAt) - 600_000).toISOString()}'`);

// Orders fail: Sales is told, and keeps the time of the last orders that did arrive.
const arrived = row.last_read_summary.ordersReadAt; reset(); failOrders = true;
await assert.rejects(readNow(business, http, save)); failOrders = false;
assert.deepEqual([row.last_read_summary.ordersFailed, row.last_read_summary.ordersReadAt], [true, arrived]);
await readNow(business, http, save); assert.equal(row.last_read_summary.ordersFailed, false);

// Shopify ends the sign-in, or it runs out: the owner is asked to sign in, not to read again. The last good summary stays.
const needs = async () => (await status(business)).connection!.needsSignIn;
reset(); signedOut = true; await assert.rejects(readNow(business, http, save), { code: "reauthorise" }); signedOut = false;
assert.deepEqual([await needs(), asked, row.last_read_summary.ordersReadAt !== null], [true, ["ThreadfloConnectionCheck"], true]);
row.access_expires_at = new Date(Date.now() - 1000).toISOString(); await assert.rejects(readNow(business, http, save), { code: "reauthorise" }); assert.equal(await needs(), true);
// The hourly token has run out and Shopify refuses a new one, because the owner removed the app: only signing in helps.
row.refresh_ciphertext = seal("refresh"); renew = 401; await assert.rejects(readNow(business, http, save), { code: "reauthorise" }); assert.equal(await needs(), true);
// Down, busy, frozen or locked, or Threadflo's own key is wrong: signing in again would not help, so it is not asked for.
for (const answer of [503, 429, 402, 403, 423, [401, "invalid_client"] as [number, string]]) { renew = answer; await assert.rejects(readNow(business, http, save), { code: "read_failed", message: /did not answer/ }, String(answer)); assert.equal(await needs(), false, String(answer)); }
// Another read renewed it a moment ago and Shopify retired the older key: the newer token that is already here is used.
renew = 401; const stale = { ...row }, get = globalThis.fetch; let first = true;
globalThis.fetch = (async (input: any, init: any = {}) => { const answer = !init.method || init.method === "GET" ? first ? stale : row : null; if (!answer) return get(input, init); first = false; return Response.json([answer]); }) as typeof fetch;
row = { ...row, access_ciphertext: seal("token"), access_expires_at: null }; await readNow(business, http, save); globalThis.fetch = get; assert.equal(await needs(), false);
row.access_expires_at = new Date(Date.now() - 1000).toISOString();
renew = 200; await readNow(business, http, save); assert.deepEqual([await needs(), row.last_error, open(row.access_ciphertext)], [false, null, "token"]);
row.access_expires_at = null; await readNow(business, http, save); assert.equal(await needs(), false);

// Shopify has not let the app read orders: said as ours to fix, never as a sign-in that ended or a shop without orders.
denied = true; await assert.rejects(readNow(business, http, save), { code: "access_denied" }); denied = false;
assert.match(row.last_error, /for Threadflo to fix/); assert.deepEqual([await needs(), row.last_read_summary.ordersFailed], [false, true]);
await readNow(business, http, save); assert.equal(row.last_error, null);

// The call came from an internet address that is not on the app's list. Also ours: signing in again would fail the same way.
blocked = true; await assert.rejects(readNow(business, http, save), { code: "access_denied", message: /for Threadflo to fix/ }); blocked = false;
assert.equal(await needs(), false); await readNow(business, http, save); assert.equal(row.last_error, null);

// Time ran out part way: the next read carries on from the same page. If Shopify will not answer for that page, it goes by time again.
reset(); connect(all); row.last_read_summary = { ordersUpTo: updatedAt, ordersReadAt: updatedAt, ordersLeft: { since: "2026-12-01T00:00:00.000Z", after: "page-9" } };
await readNow(business, http, save); assert.deepEqual([cursors[0], filters[0], row.last_read_summary.ordersLeft, row.last_read_summary.ordersComplete], ["page-9", "updated_at:>='2026-12-01T00:00:00.000Z'", null, true]);
row.last_read_summary = { ...row.last_read_summary, ordersLeft: { since: "2026-12-01T00:00:00.000Z", after: "page-9" } }; failOrders = true; await assert.rejects(readNow(business, http, save)); failOrders = false;
assert.deepEqual([row.last_read_summary.ordersLeft, row.last_read_summary.ordersUpTo], [null, updatedAt]);

// The shop is disconnected, or changed for another, while a read is running: it stops there and writes nothing over what is there now.
reset(); connect(all); more = true; during = () => { row = null; }; await assert.rejects(readNow(business, http, save), { code: "disconnected" }); assert.deepEqual([row, asked.filter(name => name === "ThreadfloVariants")], [null, []]);
connect(all); during = () => { connect(all); row.account_id = "other-caps.myshopify.com"; row.last_read_summary = { products: 7 }; }; reset();
await assert.rejects(readNow(business, http, save), { code: "disconnected" }); more = false;
assert.deepEqual([row.account_id, row.last_error, row.last_read_summary, asked.length], ["other-caps.myshopify.com", null, { products: 7 }, 2], "its key is never sent to the other shop");

// Only what the owner allowed is asked for, and orders are never reported as read when they were not.
reset(); connect(["read_products"]); await readNow(business, http, save);
assert.deepEqual([asked, row.last_read_summary.ordersComplete], [["ThreadfloConnectionCheck"], false]);

reset(); connect(all); limitOnce = true; await readNow(business, http, save);
assert.equal(asked.length, 3, "a rate limit is waited out");

deleted.length = 0; reset(); connect(all); await disconnect(business, http, save);
assert.deepEqual([saved, deleted], [["forget_channel"], []], "the connection, its orders and its stock go in one step");
console.log("PASS Shopify read now: off by default, orders then products, resumes after a failure, allowed scopes only, waits when limited, asks for a new sign-in when Shopify ended it, says when the app itself is not allowed, stops when the shop is disconnected or changed, disconnects in one step");
