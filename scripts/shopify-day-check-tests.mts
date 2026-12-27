/** One day's orders beside Shopify's own: what counts as a difference, and the server that asks. Made-up orders, no network. */
import assert from "node:assert/strict";
import { test } from "node:test";

Object.assign(process.env, { NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:59995", NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon", SUPABASE_SERVICE_ROLE_KEY: "service", THREADFLO_SHOPIFY_COMMERCE: "1" });
delete process.env.THREADFLO_SALES_TEST_DATABASE_URL;
const { checkDay, orderDifferences } = await import("../lib/threadflo/order-check");
const { checkOrders, dayOf } = await import("../lib/server/online-order-check");
type Held = Parameters<typeof orderDifferences>[0];

const now = new Date("2026-12-26T15:30:00Z"), read = "2026-12-26T15:00:00Z"; // 9 pm in India, last read at 8:30
// The time limit on a read is measured by the real clock, so the clock stands at that moment here too.
Date.now = () => now.getTime();
const line = (over = {}) => ({ id: "l1", title: "Trail Cap", option: "Olive", sku: "CAP-7", variant: "v1", quantity: 2, toSend: 2, total: "1498.00", ...over });
const order = (n: number, over: Partial<Held> = {}): Held => ({ external_order_id: `gid://shopify/Order/${n}`, order_name: `#${n}`, placed_at: "2026-12-26T08:45:00Z", source_updated_at: "2026-12-26T09:00:00Z", cancelled_at: null, gone_at: null, is_test: false,
  financial_status: "PENDING", fulfilment_status: "UNFULFILLED", currency: "INR", total: "1498.00", outstanding: "1498.00", payment_methods: ["Cash on Delivery (COD)"], lines: [line()], lines_complete: true, ...over });
const later = { source_updated_at: "2026-12-26T15:10:00Z" };
/** The differences of one order, as the screen writes them. */
const says = (ours: Partial<Held>, theirs: Partial<Held>) => orderDifferences(order(1, ours), order(1, theirs), now).map(d => [d.about, d.threadflo, d.shopify]);

test("the same order is the same, however the database and Shopify write a number, a time or a list", () => {
  assert.deepEqual(says({ total: 1498, outstanding: 1498, placed_at: "2026-12-26T08:45:00+00:00", lines: [line({ total: 1498 })] }, {}), []);
  assert.deepEqual(says({ payment_methods: ["Gift card", "COD"] }, { payment_methods: ["COD", "Gift card"] }), []);
  assert.deepEqual(says({}, { lines: [line(), line({ id: "gone", quantity: 0, toSend: 0, total: "0.00" })] }), [], "a line taken off an order is no line");
  assert.deepEqual(checkDay([order(1), order(2)], [order(2), order(1)], read, now), { ...checkDay([order(1), order(2)], [order(1), order(2)], read, now), same: 2, differ: 0 });
});

test("a missing order, an extra one, and a total that is one rupee off", () => {
  const { orders, same, differ } = checkDay([order(1), order(3), order(4, { total: "1499.00" }), order(5, { gone_at: "2026-12-26T12:00:00Z" })], [order(1), order(2), order(4), order(6, later)], read, now);
  assert.deepEqual(orders.map(o => [o.order.name, o.result, o.later]), [["#6", "missing", true], ["#4", "differs", false], ["#3", "extra", false], ["#2", "missing", false], ["#1", "same", false]], "what needs a look comes first; one Shopify deleted and Threadflo knows of is no difference");
  assert.deepEqual([same, differ], [1, 4]); assert.deepEqual(orders[1].differences, [{ about: "Total", threadflo: "₹1,499", shopify: "₹1,498" }]);
});

test("a refunded piece shows as items, amounts and payment", () => {
  assert.deepEqual(says({ financial_status: "PAID", outstanding: "0" }, { financial_status: "PARTIALLY_REFUNDED", outstanding: "0", total: "749.00", lines: [line({ quantity: 1, toSend: 1, total: "749.00" })] }),
    [["Items", "Trail Cap · Olive: 2 pcs, ₹1,498", "Trail Cap · Olive: 1 pc, ₹749"], ["Total", "₹1,498", "₹749"], ["Payment", "Paid", "Partly refunded"]]);
  assert.deepEqual(says({}, { lines: [line(), line({ id: "l2", title: "Ridge Cap", option: "Default Title", quantity: 1, toSend: 0, total: "0" })] }), [["Items", "not there", "Ridge Cap: 1 pc, 0 to send, ₹0"]]);
  assert.deepEqual(says({}, { lines_complete: false }), [["Items", "every item", "more items than were read"]]);
});

test("payment and how it is paid are told apart: two cash on delivery orders, one collected, do not match", () => {
  assert.deepEqual(says({}, { financial_status: "PAID", outstanding: "0.00" }), [["Still to pay", "₹1,498", "₹0"], ["Payment", "Payment pending", "Paid"]]);
  assert.deepEqual(says({}, { payment_methods: ["razorpay"] }), [["Paid by", "Cash on Delivery (COD)", "razorpay"]], "the same status, paid another way");
  // Each of Shopify's states stays its own, and one this app has no word for is still told apart.
  for (const [status, words] of [["PARTIALLY_PAID", "Partly paid"], ["REFUNDED", "Refunded"], ["VOIDED", "Payment cancelled"], ["EXPIRED", "Payment expired"]]) { assert.deepEqual(says({ financial_status: status }, { financial_status: status }), []); assert.deepEqual(says({}, { financial_status: status }), [["Payment", "Payment pending", words]]); }
  assert.deepEqual(says({ financial_status: null }, { financial_status: "NEW_STATE" }), [["Payment", "nothing said", "new state"]]);
});

test("sending, cancelling and deleting", () => {
  assert.deepEqual(says({}, { fulfilment_status: "PARTIALLY_FULFILLED" }), [["Sending", "Not sent", "Partly sent"]]); assert.deepEqual(says({}, { cancelled_at: "2026-12-26T10:00:00Z" }), [["Sending", "Not sent", "Cancelled"]]);
  assert.deepEqual(says({ fulfilment_status: "IN_PROGRESS" }, { fulfilment_status: "PENDING_FULFILLMENT" }), [["Sending", "in progress", "pending fulfillment"]], "Sales calls both Being sent");
  assert.deepEqual(says({ gone_at: "2026-12-26T10:00:00Z" }, {}), [["Sending", "Removed in Shopify", "Not sent"]], "it is back"); assert.deepEqual(says({ placed_at: "2026-12-25T08:45:00Z" }, {}), [["Placed", "Yesterday, 2:15 pm", "Today, 2:15 pm"]]);
  const [late] = checkDay([order(1)], [order(1, { ...later, fulfilment_status: "FULFILLED" })], read, now).orders; assert.deepEqual([late.result, late.later], ["differs", true], "Shopify changed it after Threadflo read it");
});

const business = "00000000-0000-4000-8000-000000000001", shop = "example-caps.myshopify.com", actor = (role = "owner") => ({ userId: "u", businessId: business, businessGroupId: "g", role, isDemo: false }) as any;
let connection: any, stored: any[] = [], queries: string[] = [], broken = "";
globalThis.fetch = (async (input: any, init: any = {}) => {
  const url = new URL(String(input)), table = url.pathname.split("/").pop()!; assert.equal(url.port, "59995", "only the made-up database"); assert.equal(init.method ?? "GET", "GET", "nothing is written"); queries.push(table + decodeURIComponent(url.search));
  if (table === broken) return Response.json({ message: "down" }, { status: 500 });
  if (table === "provider_connections") return Response.json(connection ? [connection] : []);
  assert.equal(table, "channel_orders"); assert.deepEqual([url.searchParams.get("business_id"), url.searchParams.get("provider_account_id")], ["eq." + business, "eq." + shop]);
  const ids = /^in\.\((.*)\)$/s.exec(url.searchParams.get("external_order_id") ?? "")?.[1].split(",").map(id => id.replace(/"/g, "")), bounds = url.searchParams.getAll("placed_at"), at = (row: any) => Date.parse(row.placed_at);
  const found = stored.filter(row => ids ? ids.includes(row.external_order_id) : bounds.every(b => b.startsWith("gte.") ? at(row) >= Date.parse(b.slice(4)) : at(row) < Date.parse(b.slice(3)))).sort((a, b) => a.external_order_id.localeCompare(b.external_order_id));
  const start = Number(url.searchParams.get("offset") ?? 0); return Response.json(found.slice(start, start + Number(url.searchParams.get("limit") ?? 1000)));
}) as typeof fetch;
const money = (amount: unknown) => ({ shopMoney: { amount: String(amount), currencyCode: "INR" } });
/** The same made-up order, as Shopify sends it. */
const node = (o: Held) => ({ id: o.external_order_id, name: o.order_name, createdAt: o.placed_at, processedAt: o.placed_at, updatedAt: o.source_updated_at, cancelledAt: o.cancelled_at, test: false, displayFinancialStatus: o.financial_status, displayFulfillmentStatus: o.fulfilment_status, currencyCode: "INR", paymentGatewayNames: o.payment_methods,
  currentTotalPriceSet: money(o.total), totalOutstandingSet: money(o.outstanding), lineItems: { pageInfo: { hasNextPage: false }, nodes: o.lines.map(l => ({ id: l.id, title: l.title, variantTitle: l.option, sku: l.sku, quantity: l.quantity, currentQuantity: l.quantity, unfulfilledQuantity: l.toSend, variant: { id: l.variant }, discountedTotalSet: money(l.total) })) } });
let filters: string[] = [];
const store = (theirs: Held[], size = 2, account = shop) => async () => ({ shop: account, name: "Example caps", scopes: [], query: async (_: string, variables: any) => { filters.push(variables.filter); const start = Number(variables.after ?? 0); return { orders: { nodes: theirs.slice(start, start + size).map(node), pageInfo: { hasNextPage: start + size < theirs.length, endCursor: String(start + size) } } }; } }) as any;
const reset = (rows: any[] = []) => { stored = rows; queries = []; filters = []; broken = ""; connection = { account_id: shop, granted_scope: ["read_orders"], last_error: null, last_read_summary: { ordersReadAt: read, ordersComplete: true, ordersFailed: false } }; };
const check = (theirs: Held[], day = "2026-12-26", over: { role?: string; reader?: any } = {}) => checkOrders(actor(over.role), day, over.reader ?? store(theirs), now.getTime());

test("one day in India is asked for, every page of it, and compared with the same day here", async () => {
  const edge = (n: number, placed_at: string) => order(n, { placed_at });
  reset([order(1), order(2), order(3), edge(8, "2026-12-25T18:29:59Z"), edge(9, "2026-12-25T18:30:00Z"), edge(7, "2026-12-26T18:30:00Z")]);
  const page = await check([order(1), order(2), order(3, { ...later, financial_status: "PAID", outstanding: "0" }), edge(9, "2026-12-25T18:30:00Z")]);
  assert.deepEqual(filters, Array(2).fill("processed_at:>='2026-12-25T18:30:00.000Z' processed_at:<'2026-12-26T18:30:00.000Z'"));
  assert.deepEqual([page.same, page.differ, page.complete, page.orders[0].order.name, page.orders[0].later, page.shop.updatedAt], [3, 1, true, "#3", true, read]);
  assert.ok(queries.every(q => !/ciphertext|provider_connections\?select=\*/.test(q)), "the tokens are not read here");
});

test("an order Threadflo holds under another day is not called missing, and a long day is read whole", async () => {
  reset([order(1, { placed_at: "2026-12-25T08:45:00Z" })]); const [moved] = (await check([order(1)])).orders; assert.deepEqual([moved.result, moved.differences.map(d => d.about)], ["differs", ["Placed"]]);
  const many = Array.from({ length: 1005 }, (_, n) => order(2000 + n)); reset([...many, order(9999)]); const long = await check(many, undefined, { reader: store(many, 500) }); assert.deepEqual([long.same, long.differ, long.orders[0].order.name, long.orders[0].result], [1005, 1, "#9999", "extra"], "past the thousand rows the database gives at once");
});

test("a day Shopify did not send whole is never an all-clear, and nothing is called missing there", async () => {
  reset([order(1), order(2), order(3)]); const clock = Date.now; let calls = 0;
  Date.now = () => ++calls > 1 ? now.getTime() + 200_000 : now.getTime(); const page = await check([order(1), order(2), order(3)]).finally(() => { Date.now = clock; });
  assert.deepEqual([page.complete, page.same, page.differ], [false, 2, 0], "the third did not come in time");
});

test("only an owner or admin, only when on, only a day Shopify can speak for, and a failed read is an error, never an all-clear", async () => {
  for (const role of ["manager", "sales", "viewer"]) { reset(); await assert.rejects(check([], undefined, { role }), { status: 403 }); assert.equal(queries.length + filters.length, 0); }
  reset(); process.env.THREADFLO_SHOPIFY_COMMERCE = ""; await assert.rejects(check([]), { status: 404 }); process.env.THREADFLO_SHOPIFY_COMMERCE = "1"; assert.equal(queries.length, 0);
  for (const day of ["", "2026-13-01", "26-12-2026", "2026-12-27", "2026-10-20", "2026-12-26'"]) await assert.rejects(check([], day), { status: 400 }, day);
  assert.equal(dayOf("2026-12-26", now.getTime()).from.toISOString(), "2026-12-25T18:30:00.000Z");
  for (const [change, state] of [[() => { connection = null; }, "not_connected"], [() => { connection.granted_scope = ["read_products"]; }, "not_allowed"], [() => { connection.last_read_summary = null; }, "never"]] as const) { reset(); change(); assert.equal((await check([order(1)])).shop.state, state); assert.equal(filters.length, 0, "Shopify is not asked"); }
  for (const table of ["provider_connections", "channel_orders"]) { reset([order(1)]); broken = table; await assert.rejects(check([order(1)]), { status: 503 }, table); }
  reset(); await assert.rejects(check([], undefined, { reader: store([], 2, "other.myshopify.com") }), { code: "disconnected" });
});
