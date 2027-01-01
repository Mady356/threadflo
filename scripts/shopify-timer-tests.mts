/** Shopify read by the timer: which shops, how much of each, and what happens when one fails. Made-up shops and connections, no network. */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";

Object.assign(process.env, {
  NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:59996", NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon", SUPABASE_SERVICE_ROLE_KEY: "service",
  PROVIDER_TOKEN_ENCRYPTION_KEY: randomBytes(32).toString("hex"), SHOPIFY_CLIENT_ID: "id", SHOPIFY_CLIENT_SECRET: "secret", SHOPIFY_REDIRECT_URI: "http://localhost:3000/x", THREADFLO_SHOPIFY_COMMERCE: "1",
});
const { readDue } = await import("../lib/integrations/providers/shopify");
const { seal } = await import("../lib/integrations/providers/store");
const { GET } = await import("../app/api/integrations/shopify/timer/route");
const { fromTimer } = await import("../lib/server/timer");

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString(), scopes = ["read_products", "read_orders", "read_locations", "read_inventory"];
type Row = Record<string, any>;
let rows: Row[] = [], cleared: URLSearchParams[] = [], down = false;
/** `quiet`: minutes since anything touched the connection. `products`: minutes since they were asked for. */
const shop = (name: string, quiet: number, products: number | null, over: Row = {}): Row => ({ business_id: "b-" + name, provider: "shopify", account_id: name + ".myshopify.com", account_name: name, access_ciphertext: seal("token"), refresh_ciphertext: null, access_expires_at: null, refresh_expires_at: null,
  granted_scope: scopes, last_error: null, created_at: ago(9000), updated_at: ago(quiet), ...over,
  last_read_summary: { products: 48, variants: 96, catalogueComplete: true, ordersUpTo: ago(200), ordersReadAt: ago(quiet), ordersFailed: false, ...(products !== null && { catalogueAskedAt: ago(products) }), ...over.last_read_summary } });
globalThis.fetch = (async (input: any, init: any = {}) => {
  const url = new URL(String(input)), table = url.pathname.split("/").pop()!, filters = [...url.searchParams].filter(([key]) => !["select", "order", "limit"].includes(key));
  assert.equal(url.port, "59996", "nothing but the made-up database is called"); assert.ok(["GET", "PATCH"].includes(init.method ?? "GET"));
  if (down) return Response.json({ message: "down" }, { status: 500 });
  if (table === "channel_sync_pages") { assert.deepEqual([init.method, JSON.parse(init.body)], ["PATCH", { payload: null }]); cleared.push(url.searchParams); return new Response(null, { status: 204 }); }
  assert.equal(table, "provider_connections");
  const found = rows.filter(row => filters.every(([key, want]) => want.startsWith("eq.") ? String(row[key]) === want.slice(3) : want.startsWith("lt.") && row[key] < want.slice(3)));
  if (init.method === "PATCH") { for (const row of found) Object.assign(row, JSON.parse(init.body)); return new Response(null, { status: 204 }); }
  if (url.searchParams.get("order")) { assert.equal(url.searchParams.get("order"), "updated_at.asc"); assert.ok(!/ciphertext|\*/.test(url.searchParams.get("select")!), "the list carries no tokens"); found.sort((a, b) => a.updated_at.localeCompare(b.updated_at)); }
  return Response.json(found);
}) as typeof fetch;

let asked: string[] = [], fails: Record<string, string> = {};
const none = { pageInfo: { hasNextPage: false }, nodes: [] };
/** The made-up Shopify. `fails` names a shop and the question it does not answer. */
const http = (async (url: any, init: any) => {
  assert.ok(init.signal instanceof AbortSignal, "a question that is never answered ends");
  const name = new URL(String(url)).hostname.split(".")[0], question = /query Threadflo(\w+)/.exec(JSON.parse(init.body).query)![1];
  asked.push(`${name} ${question}`);
  if (fails[name] === question) { if (question === "ConnectionCheck") throw new DOMException("too slow", "TimeoutError"); return new Response("{}", { status: 503 }); }
  return Response.json({ data: question === "Orders" ? { orders: none } : question === "Variants" ? { productVariants: none } : { shop: { name, myshopifyDomain: name + ".myshopify.com", currencyCode: "INR" }, productsCount: { count: 50 }, locations: { nodes: [] } } });
}) as typeof fetch;
const save = async (name: string) => name === "channel_orders_to_check" ? [] : 1, run = (seconds = 60) => readDue(Date.now() + seconds * 1000, http, save), summary = (i = 0) => rows[i].last_read_summary;
const reset = (...shops: Row[]) => { rows = shops; asked = []; fails = {}; cleared = []; down = false; };

test("orders every time, products and stock once a day, and what is known of products stays", async () => {
  reset(shop("caps", 15, 300)); const before = { ...summary() };
  assert.deepEqual(await run(), { read: 1, failed: 0, left: 0 }); assert.deepEqual(asked, ["caps ConnectionCheck", "caps Orders"]);
  assert.ok(summary().ordersReadAt > before.ordersReadAt); assert.ok(rows[0].last_read_at); assert.deepEqual([summary().variants, summary().catalogueComplete, summary().catalogueAskedAt, summary().products], [96, true, before.catalogueAskedAt, 50]); assert.equal(cleared.length, 0);
  for (const products of [24 * 60, null]) { reset(shop("caps", 15, products)); await run(); assert.deepEqual(asked, ["caps ConnectionCheck", "caps Orders", "caps Variants"], "a day old, or never asked for"); assert.ok(summary().catalogueAskedAt > ago(1)); }
  // The staged pages of product reads that are days old are emptied, for this business only.
  assert.deepEqual([cleared.length, cleared[0].get("business_id")], [1, "eq.b-caps"]); const until = cleared[0].get("observed_at")!; assert.ok(until.startsWith("lt.") && Math.abs(Date.parse(until.slice(3)) - (Date.now() - 2 * 86_400_000)) < 60_000);
});

test("the shop left alone the longest goes first, and one that fails does not stop the next", async () => {
  reset(shop("late", 20, 60), shop("latest", 90, 60), shop("busy", 40, 60)); fails = { latest: "Orders" };
  assert.deepEqual(await run(), { read: 2, failed: 1, left: 0 }); assert.deepEqual(asked.filter(q => q.endsWith("Orders")), ["latest Orders", "busy Orders", "late Orders"]);
  assert.deepEqual([rows[1].last_error, summary(1).ordersFailed, rows[0].last_error], ["Shopify did not answer. Try again in a few minutes.", true, null]); assert.ok(rows[1].updated_at > ago(1), "it goes to the back");
  reset(shop("caps", 15, 60), shop("hats", 30, 60)); assert.deepEqual(await run(0), { read: 0, failed: 0, left: 2 }, "no time left to begin one"); assert.deepEqual(asked, []);
});

test("a problem goes when what it was about is read again, and not before", async () => {
  reset(shop("caps", 15, 60, { last_error: "Shopify did not answer. Try again in a few minutes.", last_read_summary: { ordersFailed: true } })); await run(); assert.deepEqual([rows[0].last_error, summary().ordersFailed], [null, false], "it was about orders");
  reset(shop("caps", 15, 30, { last_error: "Shopify could not be read (500)" })); await run(); assert.deepEqual([rows[0].last_error, asked.length], ["Shopify could not be read (500)", 2], "it was about products, which are not asked for yet");
  reset(shop("caps", 15, 61, { last_error: "Shopify could not be read (500)" })); await run(); assert.deepEqual([rows[0].last_error, asked.at(-1)], [null, "caps Variants"], "products that failed are tried again within the hour, not the next day");
  reset(shop("caps", 15, 60)); fails = { caps: "ConnectionCheck" }; await run(); assert.equal(rows[0].last_error, "Shopify did not answer. Try again in a few minutes.", "a question that timed out");
});

test("no shop is read that should be left alone", async () => {
  reset(shop("now", 5, 60), shop("ended", 60, 60, { last_error: "Shopify no longer accepts this connection. Connect again." }), shop("expired", 60, 60, { last_error: "Shopify access has expired. Connect again." }), shop("products", 60, 60, { granted_scope: ["read_products", "read_inventory"] }), { ...shop("pay", 60, 60), provider: "razorpay" });
  assert.deepEqual([await run(), asked], [{ read: 0, failed: 0, left: 0 }, []], "just read by a person; sign-in ended; orders not allowed; not a shop");
  reset(shop("caps", 60, 60)); process.env.THREADFLO_SHOPIFY_COMMERCE = ""; down = true; assert.deepEqual([await run(), asked], [{ read: 0, failed: 0, left: 0 }, []], "off touches nothing"); process.env.THREADFLO_SHOPIFY_COMMERCE = "1";
});

test("only the timer that knows the secret is answered", async () => {
  const call = async (authorization?: string) => (await GET(new Request("https://app.threadflo.in/api/integrations/shopify/timer", { headers: authorization ? { authorization } : {} }))).status;
  reset(); delete process.env.CRON_SECRET; for (const guess of [undefined, "Bearer ", "Bearer undefined"]) assert.equal(await call(guess), 401);
  assert.equal(fromTimer({ headers: { get: () => "Bearer " } } as unknown as Request), false, "no secret is not a secret anyone can guess");
  process.env.CRON_SECRET = "a-long-secret"; for (const guess of [undefined, "Bearer a-long-secreT", "a-long-secret", "Bearer a-long-secret-and-more"]) assert.equal(await call(guess), 401);
  assert.equal(await call("Bearer a-long-secret"), 200); down = true; assert.equal(await call("Bearer a-long-secret"), 503); down = false;
  const { crons } = JSON.parse((await import("node:fs")).readFileSync(new URL("../vercel.json", import.meta.url), "utf8")); assert.ok(crons.some((c: { path: string }) => c.path === "/api/integrations/shopify/timer"));
});

test("the sign-in check lets Vercel's timer reach the route, and nothing beside it", async (t) => {
  const real = globalThis.fetch, env = { ...process.env }; t.after(() => { globalThis.fetch = real; process.env = env; });
  // As on the live app: the sign-in check is real and nobody is signed in. Vercel's timer has no session, only the secret.
  Object.assign(process.env, { NODE_ENV: "production", NEXT_PUBLIC_SUPABASE_URL: "https://abcdefghij0123456789.supabase.co", NEXT_PUBLIC_SUPABASE_ANON_KEY: "sb_publishable_x", SATVASEEKR_APP_ENV: "development", CRON_SECRET: "a-long-secret" });
  globalThis.fetch = (async () => new Response("{}", { status: 401 })) as typeof fetch;
  const { NextRequest } = await import("next/server"), { middleware } = await import("../middleware"), timer = "/api/integrations/shopify/timer";
  const ask = (path: string, method = "GET", authorization?: string) => new NextRequest(`https://app.threadflo.in${path}`, { method, headers: { host: "app.threadflo.in", ...(authorization && { authorization }) } });
  const gate = async (path: string, method = "GET") => { const said = await middleware(ask(path, method)); return said.headers.get("x-middleware-next") === "1" ? "through" : said.status; };
  assert.equal(await gate(timer), "through", "without this the timer is turned away before its own route runs, and no shop is ever read");
  for (const [path, method] of [[timer, "POST"], [timer, "DELETE"], [timer + "/", "GET"], [timer + "/x", "GET"], [timer + "s", "GET"], ["/api/integrations/shopify", "GET"], ["/api/integrations/shopify/read", "GET"], ["/api/integrations/connections", "GET"]] as const)
    assert.equal(await gate(path, method), 401, `${method} ${path}`);
  // Getting past the sign-in check opens nothing: the route still turns away whoever does not know the secret.
  for (const guess of [undefined, "Bearer a-long-secreT", "a-long-secret"]) assert.equal((await GET(ask(timer, "GET", guess))).status, 401);
});
