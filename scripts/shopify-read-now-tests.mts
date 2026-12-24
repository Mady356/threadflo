/** "Read again now" and disconnect for Shopify, end to end with a made-up shop and an in-memory connection row. No network, no database. */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

Object.assign(process.env, {
  NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:59999", NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon", SUPABASE_SERVICE_ROLE_KEY: "service",
  PROVIDER_TOKEN_ENCRYPTION_KEY: randomBytes(32).toString("hex"), SHOPIFY_CLIENT_ID: "id", SHOPIFY_CLIENT_SECRET: "secret",
  SHOPIFY_REDIRECT_URI: "http://localhost:3000/api/integrations/shopify/callback",
});
const { readNow, disconnect } = await import("../lib/integrations/providers/shopify");
const { seal } = await import("../lib/integrations/providers/store");

const business = "00000000-0000-4000-8000-000000000001", shop = "example-caps.myshopify.com";
let row: any = null; const deleted: string[] = [];
globalThis.fetch = (async (input: any, init: any = {}) => {
  const url = new URL(String(input)), table = url.pathname.split("/").pop()!;
  assert.equal(url.port, "59999", "nothing but the made-up database is called");
  if (init.method === "PATCH") Object.assign(row, JSON.parse(init.body));
  if (init.method === "DELETE") { assert.equal(url.searchParams.get("business_id"), `eq.${business}`); deleted.push(table); }
  return new Response(init.method === "GET" || !init.method ? JSON.stringify(row ? [row] : []) : null, { status: init.method && init.method !== "GET" ? 204 : 200, headers: { "content-type": "application/json" } });
}) as typeof fetch;
const connect = (scopes: string[]) => { row = { business_id: business, provider: "shopify", account_id: shop, access_ciphertext: seal("token"), refresh_ciphertext: null, access_expires_at: null, refresh_expires_at: null, granted_scope: scopes, last_read_at: null, last_read_summary: null, last_error: null }; };

const none = { pageInfo: { hasNextPage: false }, nodes: [] };
const money = { shopMoney: { amount: "10.00", currencyCode: "INR" } }, updatedAt = new Date(Date.now() - 60_000).toISOString();
const order = { id: "o1", name: "#1", createdAt: updatedAt, processedAt: updatedAt, updatedAt, cancelledAt: null, test: false, displayFinancialStatus: "PAID", displayFulfillmentStatus: "UNFULFILLED", currencyCode: "INR",
  paymentGatewayNames: [], currentTotalPriceSet: money, totalOutstandingSet: money, lineItems: none };
let asked: string[] = [], filters: string[] = [], limitOnce = false, failVariants = false, failOrders = false;
const http = (async (_url: any, init: any) => {
  if (init.method === "DELETE") return new Response(null, { status: 200 });
  const { query, variables } = JSON.parse(init.body), name = /query (\w+)/.exec(query)![1];
  assert.equal(init.headers["x-shopify-access-token"], "token");
  if (limitOnce) { limitOnce = false; return Response.json({ errors: [{ message: "Throttled", extensions: { code: "THROTTLED" } }] }); }
  asked.push(name);
  if (variables?.filter) filters.push(variables.filter);
  if (name === "ThreadfloOrders" && failOrders) return new Response("{}", { status: 500 });
  if (name === "ThreadfloVariants" && failVariants) return new Response("{}", { status: 500 });
  return Response.json({ data: name === "ThreadfloOrders" ? { orders: { ...none, nodes: [order] } } : name === "ThreadfloVariants" ? { productVariants: none }
    : { shop: { name: "Example caps", myshopifyDomain: shop, currencyCode: "INR" }, productsCount: { count: 0 }, locations: { nodes: [] } } });
}) as typeof fetch;
let saved: string[] = [];
const save = async (name: string) => { saved.push(name); return 1; };
const reset = () => { asked = []; filters = []; saved = []; };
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

// Only what the owner allowed is asked for, and orders are never reported as read when they were not.
reset(); connect(["read_products"]); await readNow(business, http, save);
assert.deepEqual([asked, row.last_read_summary.ordersComplete], [["ThreadfloConnectionCheck"], false]);

reset(); connect(all); limitOnce = true; await readNow(business, http, save);
assert.equal(asked.length, 3, "a rate limit is waited out");

deleted.length = 0; await disconnect(business, http);
assert.deepEqual(deleted, ["channel_orders", "channel_stock_levels", "provider_connections"]);
console.log("PASS Shopify read now: off by default, orders then products, resumes after a failure, allowed scopes only, waits when limited, disconnect removes orders and stock");
