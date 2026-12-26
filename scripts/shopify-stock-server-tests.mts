/** Stock differences on the server: a made-up database behind the real Supabase client. No network. */
import assert from "node:assert/strict";
import { test } from "node:test";

Object.assign(process.env, { NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:59997", NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon", SUPABASE_SERVICE_ROLE_KEY: "service", THREADFLO_SHOPIFY_COMMERCE: "1", THREADFLO_SHOPIFY_VARIANT_REVIEW: "1" });
delete process.env.THREADFLO_SALES_TEST_DATABASE_URL;
const { shopifyNext, stockDifferences } = await import("../lib/server/shopify-stock");

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`, business = uuid(1), group = uuid(2), store = uuid(3), second = uuid(4), shop = "example-caps.myshopify.com";
const item = (n: number, title: string, available: number | null, waiting = 0, options = {}, own = {}) => ({ product: uuid(n), title, options, size: null, colour: null, ...own, available, waiting });
const start = (): Record<string, any> => ({
  provider_connections: [{ business_id: business, provider: "shopify", account_id: shop, granted_scope: ["read_products", "read_orders", "read_inventory"], last_error: null, last_read_summary: { ordersReadAt: "2026-12-24T10:40:00Z", catalogueComplete: true }, access_ciphertext: "SECRET" }],
  company_entities: [{ id: store, business_group_id: group }, { id: second, business_group_id: group }],
  inventory_locations: [{ id: "shop", company_entity_id: store, location_type: "store" }, { id: "godown", company_entity_id: second, location_type: null }, { id: "karigar", company_entity_id: store, location_type: "external_party" }, { id: "elsewhere", company_entity_id: uuid(99), location_type: "store" }],
  channel_stock_authority: [],
  matches: { readAt: "2026-12-24T10:40:00Z", unmatched: 12, offSale: [], items: [item(10, "Trail Cap", 10, 0, { size: "M", colour: "Olive" }, { colour: "Olive" }), item(11, "Ridge Cap", 3, 0, { title: "Default Title" }), item(12, "Peak Cap", 4), item(13, "Beanie", 2), item(14, "Scarf", null), item(15, "Kurta", 3, 0, { size: "M" })] },
  // Trail Cap holds M and L, written on each piece. Nobody wrote a size on the kurtas.
  units: [["shop", 10, 5, { metadata: { pieceSize: "M" } }], ["godown", 10, 3, { metadata: { size: "m" } }], ["shop", 10, 6, { metadata: { pieceSize: "L" } }], ["karigar", 10, 9, { metadata: { pieceSize: "M" } }], ["elsewhere", 10, 9, { metadata: { pieceSize: "M" } }], ["shop", 15, 4], ["shop", 11, 6, { status: "sold" }], ["shop", 12, 4], ["shop", 12, 9, { metadata: { reservation: "x" } }], ["shop", 14, 1]],
});
let tables = start(), calls: { path: string; body: any }[] = [], broken = "";
globalThis.fetch = (async (input: any, init: any = {}) => {
  const url = new URL(String(input)), name = url.pathname.split("/").pop()!, body = init.body ? JSON.parse(init.body) : null, rpc = url.pathname.includes("/rpc/");
  const json = (value: any, status = 200) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json", ...(Array.isArray(value) && { "content-range": `0-${value.length - 1}/${value.length}` }) } });
  assert.equal(url.port, "59997", "Shopify is never called"); assert.equal(init.method ?? "GET", rpc ? "POST" : "GET", name + " is only read");
  calls.push({ path: url.pathname + decodeURIComponent(url.search), body });
  if (name === broken) return json({ message: "down" }, 500);
  if (name === "channel_stock_matches") return json(tables.matches);
  if (name === "channel_orders_page") return json({ total: 3, orders: [] });
  if (name === "sales_catalogue_stock_summary") return json(tables.units.map(([location_id, product, quantity, over]: any) => ({ product_id: uuid(product), location_id, status: "in_stock", quantity, metadata: {}, ...over })).filter((u: any) => body.p_products.includes(u.product_id)));
  let rows = tables[name]; assert.ok(rows, "unexpected table " + name);
  for (const [key, value] of url.searchParams) {
    if (["select", "limit", "order"].includes(key)) continue;
    const [, op, want] = /^(eq|in|is)\.(.*)$/s.exec(value)!, wanted = op === "in" ? want.slice(1, -1).split(",").map(v => v.replace(/^"|"$/g, "")) : [want];
    rows = rows.filter((row: any) => wanted.includes(String(row[key] ?? null)));
  }
  return json(rows);
}) as typeof fetch;
const actor = (role = "owner") => ({ userId: uuid(5), businessId: business, businessGroupId: group, role, isDemo: false }) as any;
const reset = (change: (t: any) => void = () => {}) => { tables = start(); calls = []; broken = ""; change(tables); };

test("every store is counted once, without pieces held, sold, with a karigar, in another business or of another size", async () => {
  reset(); const page = await stockDifferences(actor());
  assert.deepEqual(page.differences.map(row => [row.name, row.threadflo, row.shopify, row.kind, row.by]), [["Ridge Cap", 0, 3, "oversell", 3], ["Trail Cap · Olive / M", 8, 10, "more", 2]]);
  assert.deepEqual([page.total, page.next, page.agree, page.unmatched, page.noStock, page.noSize, page.notCounted, page.stores, page.shopifyCounts], [2, null, 1, 12, 1, 1, 1, 2, false]);
  assert.deepEqual([page.shop.state, page.shop.updatedAt, page.shop.failed, page.shop.complete, page.shop.canMatch], ["ready", "2026-12-24T10:40:00Z", false, true, true]);
  assert.deepEqual(calls.find(call => call.path.endsWith("channel_stock_matches"))!.body, { p_business: business, p_account: shop });
  assert.ok(!JSON.stringify(page).includes("SECRET")); assert.ok(calls.every(call => !/ciphertext|provider_connections\?select=\*/.test(call.path)));
});

test("a long list comes a page at a time, and the whole of it is counted", async () => {
  reset(t => { t.matches.items = Array.from({ length: 30 }, (_, n) => item(100 + n, "Cap " + n, 40 - n)); t.units = t.matches.items.map((_: any, n: number) => ["shop", 100 + n, 5]); });
  const first = await stockDifferences(actor()), rest = await stockDifferences(actor(), first.next!);
  assert.deepEqual([first.differences.length, first.next, first.total, rest.differences.length, rest.next, rest.total], [25, 25, 30, 5, null, 30]);
  assert.equal(new Set([...first.differences, ...rest.differences].map(row => row.item)).size, 30); assert.equal(first.differences[0].by, 35, "the largest first");
});

test("the Shopify page's numbers, and none that is not known", async () => {
  reset(); assert.deepEqual(await shopifyNext(actor("admin")), { toSend: 3, toReview: 12, toCheck: 2, matched: 6 });
  assert.equal(calls.find(call => call.path.endsWith("channel_orders_page"))!.body.p_view, "to_send");
  reset(t => { t.matches.readAt = null; t.provider_connections[0].last_read_summary = null; }); assert.deepEqual(await shopifyNext(actor()), { toSend: null, toReview: null, toCheck: null, matched: 0 });
  reset(t => { t.provider_connections[0].granted_scope = ["read_products", "read_orders"]; }); assert.deepEqual(await shopifyNext(actor()), { toSend: 3, toReview: null, toCheck: null, matched: 0 }, "orders were allowed, stock was not");
  reset(); process.env.THREADFLO_SHOPIFY_VARIANT_REVIEW = ""; const without = await shopifyNext(actor()); process.env.THREADFLO_SHOPIFY_VARIANT_REVIEW = "1"; assert.equal(without.toReview, null, "no number for a screen that is off");
});

test("each reason there is nothing to compare is told apart, and an old or broken update says so", async () => {
  for (const [change, state] of [[(t: any) => { t.provider_connections = []; }, "not_connected"], [(t: any) => { t.provider_connections[0].granted_scope = ["read_products"]; }, "not_allowed"], [(t: any) => { t.matches.readAt = null; }, "never"]] as const) {
    reset(change); const page = await stockDifferences(actor()); assert.deepEqual([page.shop.state, page.total, page.agree, page.unmatched], [state, 0, 0, 0]);
  }
  const after = async (last_error: string | null) => { reset(t => { t.provider_connections[0].last_error = last_error; }); const { shop } = await stockDifferences(actor()); return [shop.failed, shop.signedOut]; };
  assert.deepEqual([await after(null), await after("Shopify could not be read (503)"), await after("Shopify no longer accepts this connection. Connect again."), await after("Shopify access has expired. Connect again.")], [[false, false], [true, false], [true, true], [true, true]]);
  reset(t => { t.provider_connections[0].last_read_summary.catalogueComplete = false; }); assert.equal((await stockDifferences(actor())).shop.complete, false);
  const chosen = (account: string) => ({ business_id: business, role: "primary", location_id: null, revoked_at: null, source: "provider_account", provider_account_id: account });
  reset(t => { t.channel_stock_authority = [chosen(shop)]; }); assert.equal((await stockDifferences(actor())).shopifyCounts, true);
  reset(t => { t.channel_stock_authority = [chosen("other.myshopify.com")]; }); assert.equal((await stockDifferences(actor())).shopifyCounts, false);
});

test("only an owner or admin, only when switched on, and a failed read is an error, never an all-clear", async () => {
  for (const role of ["manager", "sales", "inventory", "viewer"]) { reset(); await assert.rejects(stockDifferences(actor(role)), { status: 403 }, role); await assert.rejects(shopifyNext(actor(role)), { status: 403 }, role); assert.equal(calls.length, 0); }
  reset(); process.env.THREADFLO_SHOPIFY_COMMERCE = ""; await assert.rejects(stockDifferences(actor()), { status: 404 }); assert.equal(calls.length, 0, "off touches nothing"); process.env.THREADFLO_SHOPIFY_COMMERCE = "1";
  for (const table of ["provider_connections", "channel_stock_matches", "company_entities", "inventory_locations", "sales_catalogue_stock_summary", "channel_stock_authority"]) { reset(); broken = table; await assert.rejects(stockDifferences(actor()), { status: 503 }, table); }
  reset(); broken = "channel_orders_page"; await assert.rejects(shopifyNext(actor()), { status: 503 });
});
