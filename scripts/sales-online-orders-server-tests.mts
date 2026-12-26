/** Online orders on the server: a made-up database behind the real Supabase client. No network. */
import assert from "node:assert/strict";
import { test } from "node:test";

Object.assign(process.env, { NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:59998", NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon", SUPABASE_SERVICE_ROLE_KEY: "service", THREADFLO_SHOPIFY_COMMERCE: "1", THREADFLO_SHOPIFY_VARIANT_REVIEW: "1" });
delete process.env.THREADFLO_SALES_TEST_DATABASE_URL;
const { onlineOrders, onlineOrderDetail } = await import("../lib/server/online-orders");

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`, business = uuid(1), group = uuid(2), entity = uuid(3), shop = "example-caps.myshopify.com";
const at = { business_id: business, provider: "shopify", provider_account_id: shop }, item = uuid(10), other = uuid(11);
const order = { ...at, external_order_id: "gid://shopify/Order/1042", order_name: "#1042", placed_at: "2026-12-24T08:45:00Z", cancelled_at: null, is_test: false, financial_status: "PENDING", fulfilment_status: "UNFULFILLED", currency: "INR", total: 1498, outstanding: 1498,
  payment_methods: ["COD"], lines_complete: true, lines: ["v1", "v2", "v3", "v4"].map((variant, i) => ({ id: "l" + i, title: "Cap " + i, option: null, sku: null, variant, quantity: 1, toSend: 1, total: "10" })) };
const start = (): Record<string, any[]> => ({
  provider_connections: [{ business_id: business, provider: "shopify", account_id: shop, granted_scope: ["read_products", "read_orders"], last_read_summary: { ordersReadAt: "2026-12-24T10:40:00Z", ordersComplete: true, ordersFailed: false }, access_ciphertext: "SECRET" }],
  channel_orders: [order, { ...order, business_id: uuid(99), external_order_id: "gid://shopify/Order/7" }],
  channel_variant_mappings: [{ ...at, external_variant_id: "v1", decision: "confirmed", product_id: item, decided_fingerprint: "a" }, { ...at, external_variant_id: "v2", decision: "confirmed", product_id: other, decided_fingerprint: "old" },
    { ...at, external_variant_id: "v3", decision: "rejected", product_id: null, decided_fingerprint: "c" }, { ...at, external_variant_id: "v4", decision: "confirmed", product_id: other, decided_fingerprint: "d" }],
  channel_matches: [{ variant: "v1", product: item, on_sale: true, options: { size: "M", colour: "Olive" }, size: null, colour: "Olive" }, { variant: "v2", product: null, on_sale: true, options: {}, size: null, colour: null }, { variant: "v3", product: null, on_sale: false, options: {}, size: null, colour: null }],
  inventory_locations: [{ id: "here", company_entity_id: entity, location_type: "store" }, { id: "back", company_entity_id: entity, location_type: null }, { id: "away", company_entity_id: uuid(4), location_type: "store" },
    { id: "karigar", company_entity_id: entity, location_type: "external_party" }, { id: "moving", company_entity_id: entity, location_type: "transit" }],
  inventory_units: [], item_colour_code_aliases: [], purchase_item_code_map: [], products: [{ id: item, business_group_id: group, sku: "TF-7" }],
});
let tables = start(), calls: { path: string; body: any }[] = [], broken = "";
const unit = (location_id: string, quantity: number, over: { status?: string; metadata?: object } = {}) => ({ product_id: item, location_id, status: "in_stock", quantity, ...over, metadata: { pieceSize: "M", ...over.metadata } });
globalThis.fetch = (async (input: any, init: any = {}) => {
  const url = new URL(String(input)), name = url.pathname.split("/").pop()!, body = init.body ? JSON.parse(init.body) : null, json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
  assert.equal(url.port, "59998", "Shopify is never called"); assert.ok(["GET", "POST"].includes(init.method ?? "GET"));
  calls.push({ path: url.pathname + decodeURIComponent(url.search), body });
  if (name === broken) return json({ message: "down" }, 500);
  if (name === "channel_matches") { assert.deepEqual([body.p_business, body.p_account], [business, shop]); return json(tables.channel_matches.filter(row => body.p_variants.includes(row.variant))); }
  if (name === "channel_orders_page") return json({ total: 3, orders: [tables.channel_orders[0]] });
  if (name === "sales_catalogue_stock_summary") return json([unit("here", 5), unit("back", 3), unit("here", 4, { metadata: { pieceSize: "L" } }), unit("here", 2, { metadata: { pieceSize: null } }), unit("away", 40), unit("karigar", 7), unit("moving", 2), unit("here", 9, { status: "reserved" }), unit("here", 9, { metadata: { reservation: "x" } }), unit("here", 9, { metadata: { condition: "Damaged" } })].filter(u => body.p_products.includes(u.product_id)));
  assert.equal(init.method ?? "GET", "GET", name + " is only read");
  let rows = tables[name]; assert.ok(rows, "unexpected table " + name);
  for (const [key, value] of url.searchParams) {
    if (["select", "limit", "order"].includes(key)) continue;
    const [, op, want] = /^(eq|in)\.(.*)$/s.exec(value)!, wanted = op === "in" ? want.slice(1, -1).split(",").map(v => v.replace(/^"|"$/g, "")) : [want];
    rows = rows.filter(row => wanted.includes(String(row[key])));
  }
  return json(rows);
}) as typeof fetch;
const actor = (role = "owner") => ({ userId: uuid(5), businessId: business, businessGroupId: group, role, isDemo: false }) as any;
const list = (over = {}, role?: string) => onlineOrders(actor(role), { entity, view: "to_send", query: "", offset: 0, ...over });
const reset = () => { tables = start(); calls = []; broken = ""; };

test("only a match that still holds is used, and stock is this store's sellable pieces", async () => {
  reset();
  const page = await list(), [found] = page.orders;
  assert.deepEqual(found.lines.map(line => [line.item, line.inStock, line.matchable]), [[item, 8, false], [null, null, true], [null, null, false], [null, null, false]], "matched; changed in Shopify; not on sale; not in its product list");
  assert.deepEqual(found.lines.map(line => line.unsure), [2, 0, 0, 0], "four pieces are another size, and two do not say");
  assert.deepEqual([page.total, page.next, page.shop.state], [3, 1, "ready"]);
  const asked = calls.find(call => call.path.endsWith("channel_orders_page"))!.body;
  assert.deepEqual([asked.p_business, asked.p_account, asked.p_view, asked.p_limit], [business, shop, "to_send", 25]);
  assert.ok(!JSON.stringify(page).includes("SECRET")); assert.ok(calls.every(call => !/ciphertext|select=\*.*provider_connections|provider_connections\?select=\*/.test(call.path)));
});

test("a scanned Threadflo code finds the orders of the variant it is matched to", async () => {
  reset(); await list({ query: "tf-7" });
  assert.deepEqual(calls.find(call => call.path.endsWith("channel_orders_page"))!.body.p_variants, ["v1"]);
  reset(); await list({ query: "nothing" }); assert.deepEqual(calls.find(call => call.path.endsWith("channel_orders_page"))!.body.p_variants, []);
});

test("one order is found by its number, in this business only", async () => {
  reset(); const detail = await onlineOrderDetail(actor("sales"), entity, "1042");
  assert.equal(detail.shopifyUrl, "https://example-caps.myshopify.com/admin/orders/1042"); assert.equal(detail.order.id, "1042");
  for (const missing of ["7", "x", "", "1042'"]) await assert.rejects(onlineOrderDetail(actor(), entity, missing), { status: 404 });
});

test("without a shop that shares its orders, no order is read and the reason is told apart", async () => {
  for (const [change, state] of [[(t: any) => { t.provider_connections = []; }, "not_connected"], [(t: any) => { t.provider_connections[0].granted_scope = ["read_products"]; }, "not_allowed"], [(t: any) => { t.provider_connections[0].last_read_summary = { products: 4 }; }, "never"]] as const) {
    reset(); change(tables); const page = await list();
    assert.deepEqual([page.shop.state, page.orders.length, calls.length], [state, 0, 1]);
  }
  reset(); process.env.THREADFLO_SHOPIFY_COMMERCE = ""; const off = await list(); process.env.THREADFLO_SHOPIFY_COMMERCE = "1";
  assert.deepEqual([off.shop.state, calls.length], ["off", 0], "off touches nothing");
});

test("only an owner or admin is offered an update or a match, and a failed read is an error, never an empty list", async () => {
  for (const [role, may] of [["owner", true], ["admin", true], ["manager", false], ["sales", false]] as const) { reset(); const { shop: seen } = await list({}, role); assert.deepEqual([seen.canUpdate, seen.canMatch], [may, may], role); }
  for (const table of ["provider_connections", "channel_orders_page", "channel_matches", "sales_catalogue_stock_summary", "inventory_locations"]) { reset(); broken = table; await assert.rejects(list(), { status: 503 }, table); }
});
