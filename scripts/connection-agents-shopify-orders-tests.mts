/** Agents 2, 3 and 5 on Shopify orders: can it go today, was its sale recorded, why stock differs. A made-up shop and database; no network. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { actor, business, entity, group, installFakeDatabase, noTokensRead, otherBusiness, otherEntity, stores, userId, uuid } from "./connection-agents/fake-db.mts";

Object.assign(process.env, { THREADFLO_SHOPIFY_COMMERCE: "1", THREADFLO_SHOPIFY_VARIANT_REVIEW: "1" });
const fake = installFakeDatabase();
const { linesFor, viewFor, listFor } = await import("../lib/server/connection-agents/index");
const { MODULES } = await import("../lib/server/connection-agents/modules");
const { onlineSale } = await import("../lib/server/connection-agents/online-sale");
const { dueWords, whereItem } = await import("../lib/connection-agents/can-go");
const { likely } = await import("../lib/connection-agents/stock-why");
const { saleOfOrder, openSale, itemsTotal } = await import("../lib/threadflo/online-sale");
const { catalogueLine } = await import("../components/threadflo/sales/useSalesCatalogue");
const { newSaleDocument } = await import("../lib/threadflo/sales-new-document");
const { saleTax } = await import("../lib/tax/sales");

const shop = "example-caps.myshopify.com", at = { business_id: business, provider: "shopify", provider_account_id: shop }, gid = (n: number) => `gid://shopify/Order/${n}`;
const olive = uuid(10), sand = uuid(11), slate = uuid(12), HOUR = 3_600_000, now = Date.now(), ago = (days: number) => new Date(now - days * 24 * HOUR).toISOString();
const day = (days: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(now + days * 24 * HOUR));
const line = (id: string, variant: string | null, quantity = 1, toSend = quantity, over: object = {}) => ({ id, title: "Cap " + id, option: "M", sku: null, variant, quantity, toSend, total: String(749 * quantity), ...over });
const order = (n: number, lines: object[], over: object = {}) => ({ ...at, external_order_id: gid(n), order_name: "#" + n, placed_at: ago(3), cancelled_at: null, gone_at: null, is_test: false, financial_status: "PAID", fulfilment_status: "UNFULFILLED", currency: "INR", total: "1498.00", outstanding: "0", payment_methods: [], lines_complete: true, tracking: [], lines,
  // Sent by mistake by some future reader: none of it may ever come out.
  customer_name: "Made Up Person", phone: "+919999900000", email: "person@example.test", ...over });
const sent = (n: number, lines: object[], over: object = {}) => order(n, lines.map(one => ({ ...one, toSend: 0 })), { fulfilment_status: "FULFILLED", tracking: [{ number: "1", at: ago(2) }], ...over });
const unit = (product: string, location: string, quantity: number, over: { status?: string; metadata?: object } = {}) => ({ product_id: product, location_id: location, status: "in_stock", quantity, ...over, metadata: { pieceSize: "M", ...over.metadata } });
type Setup = { on?: string[]; orders?: object[]; units?: object[]; jobs?: { unsaid: number; held: object[] } | null; sales?: object[]; stock?: object[]; counter?: object[]; visits?: object[]; released?: string; size?: string | null };
function start({ on = ["can-go-today"], orders = [], units = [], jobs = { unsaid: 0, held: [] }, sales = [], stock = [], counter = [], visits = [], released = business, size = "M" }: Setup) {
  process.env.THREADFLO_CONNECTION_AGENTS = released;
  fake.reset({ provider_connections: [{ business_id: business, provider: "shopify", account_id: shop, granted_scope: ["read_products", "read_orders", "read_inventory"], last_error: null, last_read_summary: { ordersReadAt: ago(0) } }], accounting_connections: [], meta_ads_connections: [],
    channel_orders: [...orders, order(9999, [line("x", "v-olive")], { business_id: otherBusiness })], online_order_sales: sales, company_entities: [{ id: entity, business_group_id: group }, { id: otherEntity, business_group_id: group }, { id: uuid(77), business_group_id: uuid(78) }],
    inventory_locations: [{ id: "here", company_entity_id: entity, location_type: "store" }, { id: "branch", company_entity_id: otherEntity, location_type: "store" }, { id: "karigar", company_entity_id: entity, location_type: "external_party" }], sales_visits: visits });
  fake.rpc.connection_agent_switches_of = () => Object.fromEntries(on.map(key => [key, { on: true }]));
  const products: Record<string, string> = { "v-olive": olive, "v-sand": sand, "v-slate": slate };
  fake.rpc.channel_matches = body => body.p_variants.filter((v: string) => v.startsWith("v-")).map((variant: string) => ({ variant, product: products[variant] ?? null, on_sale: true, options: { size: "M" }, size, colour: null }));
  fake.rpc.sales_catalogue_stock_summary = body => { assert.equal(body.p_group, group); return (units as any[]).filter(one => body.p_products.includes(one.product_id)); };
  fake.rpc.pieces_with_karigars = body => { assert.deepEqual([body.p_business, body.p_group], [business, group]); return jobs; };
  fake.rpc.channel_stock_matches = () => ({ readAt: ago(0), unmatched: 0, items: stock });
  fake.rpc.counter_sales_of = body => { assert.equal(body.p_business, business); return counter; };
}
const ask = (slot: any, params: Record<string, string>, role = "owner") => linesFor(actor(role), slot, entity, new URLSearchParams(params), MODULES, stores);
const flag = async (setup: Setup, role?: string) => { start(setup); const ids = (setup.orders as any[]).map(one => one.order_name.slice(1)).join(","); return Object.fromEntries((await ask("online_orders", { view: "to_send", orders: ids }, role)).map(one => one.kind === "flag" ? [one.order, one.text] : ["?", "?"])); };
const notes = async (setup: Setup, id: string) => { start(setup); return Object.fromEntries((await ask("online_order", { id })).map(one => one.kind === "line_note" ? [one.line, one.text] : [one.kind, one])); };
const held = (product: string, pieces: number, due: string | null, name = "Ramesh", where = entity) => ({ product, pieces, with: [{ entity: where, name, due }] });

test("2 · an order goes today only when every piece to send is matched, counted and here", async () => {
  const units = [unit(olive, "here", 2), unit(sand, "here", 1)];
  assert.deepEqual(await flag({ units, orders: [order(1, [line("a", "v-olive"), line("b", "v-sand")])] }), { 1: "Can go today" });
  assert.deepEqual(await flag({ units, orders: [order(1, [line("a", "v-olive"), line("b", "v-olive", 2)])] }), { 1: "No piece anywhere for 1" }, "two lines of one item need their pieces together");
  assert.deepEqual(await flag({ units, orders: [order(1, [line("a", "v-olive"), line("b", "other")]), order(2, [line("a", "v-olive"), line("b", null)]), order(3, [line("a", "other")]), order(4, [line("a", "v-olive")], { lines_complete: false })] }), {}, "an item that is not matched, or not read, gets no claim, and no order with one can go");
  assert.deepEqual(await flag({ units, orders: [order(1, [line("a", "v-olive")], { fulfilment_status: "ON_HOLD" }), order(2, [line("a", "v-olive")], { cancelled_at: ago(1) }), order(3, [line("a", "v-olive")], { is_test: true }), sent(4, [line("a", "v-olive")]), order(5, [line("a", "v-olive")], { placed_at: ago(70) })] }), {}, "on hold, cancelled, a test, sent, too old");
});

test("2 · an order with something to print or choose is to be made first, whatever plain pieces are here", async () => {
  const units = [unit(olive, "here", 9), unit(sand, "here", 9)], orders = [order(1, [line("a", "v-olive"), line("b", "v-sand")]), order(2, [line("c", "v-olive")]), order(3, [line("d", null)]), order(4, [line("e", "v-olive")], { fulfilment_status: "ON_HOLD" }), order(5, [line("f", "v-olive", 2, 0), line("g", "v-sand")])], on = ["can-go-today", "custom-orders"];
  const with4 = (setup: Setup) => { start(setup); fake.rpc.channel_custom_orders = body => { assert.deepEqual([body.p_business, body.p_account], [business, shop]); return [["1", "a"], ["3", "d"], ["4", "e"], ["5", "f"]].map(([n, id]) => ({ id: gid(Number(n)), name: "#" + n, placedAt: ago(1), lines: [id] })); }; };
  const rows = async () => Object.fromEntries((await ask("online_orders", { view: "to_send", orders: "1,2,3,4,5" }, "sales") as any[]).map(one => [one.order, one.text]));
  with4({ on, units, orders }); assert.deepEqual(await rows(), { 1: "To be made first", 2: "Can go today", 3: "To be made first", 5: "Can go today" }, "one on hold keeps its own words, and a custom piece already sent is not waited for");
  with4({ on, units, orders }); assert.deepEqual((await ask("online_order", { id: "1" }) as any[]).filter(one => one.kind === "line_note").map(one => [one.line, one.text]), [["a", "to be made first"], ["b", "in the shop"]]);
  with4({ on, units, orders }); fake.broken.add("channel_custom_orders"); assert.deepEqual(await rows(), {}, "when that cannot be read, no order is said to go");
  with4({ on: ["can-go-today"], units, orders }); assert.equal((await rows())[1], "Can go today"); assert.ok(fake.calls.every(call => !call.path.includes("channel_custom_orders")), "while 4 is off nothing is known, and nothing is asked");
});

test("2 · a piece nobody wrote a size on is never counted as there, and never as missing", async () => {
  const units = [unit(olive, "here", 3, { metadata: { pieceSize: null } })], orders = [order(1, [line("a", "v-olive")])];
  assert.deepEqual(await flag({ units, orders, size: null }), {});
  assert.deepEqual(await notes({ units, orders, size: null }, "1"), {}, "the usual words stay: size or colour not recorded");
  assert.deepEqual(await flag({ units: [unit(olive, "here", 0), unit(olive, "branch", 3, { metadata: { pieceSize: null } })], orders, size: null }), {}, "nor one in another shop");
});

test("2 · only what is left to send counts on an order sent in part", async () => {
  const orders = [order(1, [line("a", "v-olive", 3, 1), line("b", "v-sand", 1, 0)], { fulfilment_status: "PARTIALLY_FULFILLED" })], units = [unit(olive, "here", 1), unit(sand, "here", 0)];
  assert.deepEqual(await flag({ units, orders }), { 1: "Can go today" });
  assert.deepEqual(await notes({ units, orders }, "1"), { a: "2 sent · in the shop" });
});

test("2 · waiting for a karigar: who, how many and when, and never a name from a shop this person does not see", async () => {
  const units = [unit(olive, "here", 1)], orders = [order(1, [line("a", "v-olive", 3)])], jobs = { unsaid: 0, held: [held(olive, 5, day(0))] };
  assert.deepEqual(await flag({ units, orders, jobs }), { 1: "Waits for Ramesh · 2 pcs due today" });
  assert.deepEqual(await notes({ units, orders, jobs }, "1"), { a: "1 in the shop · the rest with Ramesh · due today" });
  assert.deepEqual(await flag({ units, orders, jobs: { unsaid: 0, held: [held(olive, 1, day(0)), held(olive, 2, null, "Salim")] } }), { 1: "Waits for 2 karigars · 2 pcs, no due date" }, "one of them has no date, so no date is given");
  assert.deepEqual(await flag({ units, orders, jobs: { unsaid: 0, held: [held(olive, 5, day(1), "Ramesh", otherEntity)] } }, "sales"), { 1: "Waits for a karigar · 2 pcs due tomorrow" });
  assert.deepEqual(await flag({ units: [], orders, jobs: { unsaid: 0, held: [held(olive, 3, day(0))] } }), { 1: "Waits for Ramesh · 3 pcs due today" }, "a new item whose first pieces are being made");
});

test("2 · a job typed by hand is not known: never zero, never a date", async () => {
  const units = [unit(olive, "here", 0)], orders = [order(1, [line("a", "v-olive", 2)])];
  for (const jobs of [{ unsaid: 1, held: [] }, { unsaid: 1, held: [held(olive, 1, day(2))] }, null]) {
    assert.deepEqual(await flag({ units, orders, jobs }), { 1: "Not in the shop · karigar not known" });
    assert.deepEqual(await notes({ units, orders, jobs }, "1"), { a: "none in the shop · karigar not known" });
  }
  assert.deepEqual(await flag({ units, orders, jobs: { unsaid: 1, held: [held(olive, 2, day(0))] } }), { 1: "Waits for Ramesh · 2 pcs due today" }, "enough are known to be with him, whatever else is out");
  assert.deepEqual(await flag({ units: [unit(olive, "here", 0, { metadata: { pieceSize: "M" } })], orders, size: null, jobs: { unsaid: 0, held: [held(olive, 9, day(0))] } }), { 1: "Not in the shop · karigar not known" }, "a job for an item of several sizes does not say which");
});

test("2 · no piece anywhere is true of every shop, and not said of a piece that is kept aside or never counted", async () => {
  const orders = [order(1, [line("a", "v-olive"), line("b", "v-sand")])], sandHere = unit(sand, "here", 4);
  assert.deepEqual(await flag({ units: [sandHere, unit(olive, "here", 0)], orders }), { 1: "No piece anywhere for 1" });
  assert.deepEqual(await notes({ units: [sandHere, unit(olive, "here", 0)], orders }, "1"), { a: "no piece anywhere", b: "in the shop" });
  assert.deepEqual(await flag({ units: [sandHere, unit(olive, "branch", 1)], orders }), { 1: "In another shop of yours" });
  assert.deepEqual(await flag({ units: [sandHere, unit(olive, "here", 1, { status: "reserved" })], orders }), { 1: "No free piece in the shop" });
  assert.deepEqual(await flag({ units: [sandHere], orders }), {}, "no piece of it was ever recorded, which is not the same as none");
  assert.equal(whereItem(3, 1, 0, { otherShops: 0, otherUnsure: 0, kept: false, making: 1, karigars: [], unsaid: false }).missing, 1);
});

test("2 · days are India's, and the last one counts", () => {
  const noon = new Date("2026-12-29T20:00:00Z"), due = (...days: (string | null)[]) => dueWords(days.map(one => ({ name: "R", due: one })), noon); // 30 December in India, a Wednesday
  assert.deepEqual([due("2026-12-30"), due("2026-12-31"), due("2027-01-02"), due("2027-01-06"), due("2026-12-28"), due("2026-12-31", "2027-01-02"), due("2026-12-31", null), due("soon"), due()],
    ["due today", "due tomorrow", "due Saturday", "due 6 Jan 2027", "due 28 Dec, late", "due Saturday", "no due date", "no due date", "no due date"]);
});

const recorded = (n: number, visit = uuid(60)) => ({ ...at, external_order_id: gid(n), order_name: "#" + n, visit_id: visit, recorded_at: ago(1) });
const shortAgo = (days: number) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", ...(day(-days).slice(0, 4) !== day(0).slice(0, 4) && { year: "numeric" }) }).format(new Date(ago(days)));
const threeOn = ["sale-not-recorded"];
test("3 · sent orders with no sale come first, each opening its sale, and only a sale recorded from the order counts", async () => {
  const orders = [sent(1036, [line("a", "v-olive")]), sent(1033, [line("a", "v-olive")], { tracking: [], placed_at: ago(5) }), sent(1030, [line("a", "v-olive")]), order(1041, [line("a", "v-olive")]), order(1042, [line("a", "v-olive", 2, 1)], { fulfilment_status: "PARTIALLY_FULFILLED" }),
    sent(1020, [line("a", "v-olive")], { cancelled_at: ago(1) }), sent(1021, [line("a", "v-olive")], { is_test: true }), sent(1022, [line("a", "v-olive", 0)]), sent(1000, [line("a", "v-olive")], { placed_at: ago(50), tracking: [{ at: ago(45) }] })];
  start({ on: threeOn, orders, sales: [recorded(1030), { ...recorded(1036), business_id: otherBusiness }, { ...recorded(1036), provider_account_id: "another.myshopify.com" }] });
  const lines = await ask("online_orders", { view: "done", orders: "1036,1030,1020,1000" }, "sales");
  assert.deepEqual(lines[0], { kind: "group", view: "done", heading: "2 with no sale recorded", agent: "sale-not-recorded", rows: [
    { title: "#1036", detail: `Sent ${shortAgo(2)} · no sale recorded`, value: "Record", href: "/sales/orders/online/record?id=1036" },
    { title: "#1033", detail: `Sent · ordered ${shortAgo(5)} · no sale recorded`, value: "Record", href: "/sales/orders/online/record?id=1033" }] }, "not one sent in part, cancelled, a test, empty, or sent before the last 30 days");
  assert.deepEqual(lines.slice(1).map(one => one.kind === "flag" && [one.order, one.text]), [["1036", `Sent ${shortAgo(2)} · no sale recorded`], ["1030", `Sent ${shortAgo(2)} · sale recorded`], ["1000", `Sent ${shortAgo(45)} · no sale recorded`]]);
  assert.deepEqual(await ask("online_orders", { view: "to_send", orders: "1041" }), []);
  assert.equal((await listFor(actor(), "shopify", MODULES, stores)).find(one => one.key === "sale-not-recorded")?.count, "2 to record");
  assert.ok(noTokensRead(fake)); assert.doesNotMatch(JSON.stringify(lines), /Made Up|99999|@/);
  assert.ok(fake.calls.every(call => call.method === "GET" || /^\/rest\/v1\/rpc\/(connection_agent_switches_of|channel_matches|sales_catalogue_stock_summary)/.test(call.path)), "nothing is written");
});

test("3 · on the order: the button, or the sale it has", async () => {
  const orders = [sent(1036, [line("a", "v-olive")]), sent(1030, [line("a", "v-olive")]), order(1041, [line("a", "v-olive")]), sent(1020, [line("a", "v-olive")], { cancelled_at: ago(1) })];
  start({ on: threeOn, orders, sales: [recorded(1030)] });
  assert.deepEqual((await ask("online_order", { id: "1036" }, "sales")).map(one => one.kind === "action" ? [one.label, one.href] : one.kind), ["notice", ["Record the sale", "/sales/orders/online/record?id=1036"]]);
  assert.deepEqual(await ask("online_order", { id: "1030" }), [{ kind: "row", title: "Sale recorded", detail: shortAgo(1), href: `/sales?visit=${uuid(60)}`, agent: "sale-not-recorded" }]);
  for (const id of ["1041", "1020", "9999", "x", ""]) assert.deepEqual(await ask("online_order", { id }), [], id || "no number");
  fake.broken.add("online_order_sales");
  assert.deepEqual(await ask("online_order", { id: "1036" }), [], "when the sales cannot be looked up, it does not say there is none");
});

test("3 · the day it was sent is the first of its tracking entries", async () => {
  const of = async (tracking: object[]) => { start({ on: threeOn, orders: [sent(1036, [line("a", "v-olive")], { tracking })] }); const [group] = await ask("online_orders", { view: "done", orders: "" }); return group?.kind === "group" ? group.rows[0].detail : null; };
  assert.equal(await of([{ number: "2", company: "Example Express", at: ago(1) }, { number: "1", company: null, at: ago(4) }, { number: "3", company: null, at: "not a time" }]), `Sent ${shortAgo(4)} · no sale recorded`);
  for (const none of [[], [{ number: "1", company: null, at: null }], [{ number: "1" }]]) assert.equal(await of(none), `Sent · ordered ${shortAgo(3)} · no sale recorded`);
  assert.equal(await of([{ number: "1", at: ago(31) }, { number: "2", at: ago(1) }]), null, "the 30 days go by the same day");
});

test("3 · a long first list is cut short with the rest one tap away, and feeds Orders that need you", async () => {
  start({ on: [...threeOn, "orders-need-you"], orders: Array.from({ length: 14 }, (_, n) => sent(2000 + n, [line("a", "v-olive")])) });
  const [found] = await ask("online_orders", { view: "done", orders: "" });
  assert.ok(found.kind === "group" && found.rows.length === 11 && found.heading === "14 with no sale recorded");
  assert.deepEqual(found.kind === "group" && found.rows[10], { title: "See all", detail: "4 more", href: "/more/integrations/tells/view?agent=sale-not-recorded&view=list" });
  assert.equal((await viewFor(actor(), "sale-not-recorded", "list", new URLSearchParams(), entity, MODULES, stores))?.sections[0].rows?.length, 14);
  const [needs] = await ask("sales_orders", {});
  assert.deepEqual(needs.kind === "row" && [needs.title, needs.detail], ["14 online orders need you", "14 sent orders with no sale recorded"]);
});

test("3 · the order for the sale screen: what goes in, what cannot, and nothing while it is off", async () => {
  const orders = [sent(1036, [line("a", "v-olive", 2), line("b", "other"), line("c", null)], { total: "2346.00" }), order(1041, [line("a", "v-olive")])], open = (id = "1036", role = "sales", where = entity) => onlineSale(actor(role), where, id, stores);
  start({ on: threeOn, orders, units: [unit(olive, "here", 1)], visits: [{ id: uuid(70), business_id: business, company_entity_id: entity, created_by: uuid(6), status: "active", "document->document->h->>online_order_id": gid(1036) }] });
  const sale = (await open())!;
  assert.deepEqual(sale.items.map(one => [one.item, one.quantity, one.total, one.here]), [[olive, 2, 1498, 1]]);
  assert.deepEqual(sale.unmatched.map(one => one.name), ["Cap b · M", "Cap c · M"]);
  assert.deepEqual([sale.recorded, sale.draft, sale.canMatch, sale.order.name], [null, null, false, "#1036"], "somebody else's draft is not opened");
  assert.doesNotMatch(JSON.stringify(sale), /Made Up|99999|@/);
  fake.tables.sales_visits[0].created_by = userId;
  assert.equal((await open())!.draft, uuid(70), "the one this person began is carried on with");
  for (const id of ["1041", "9999", "nothing"]) assert.equal(await open(id), null, id);
  await assert.rejects(open("1036", "sales", otherEntity), { status: 403 });
  start({ on: threeOn, orders, sales: [recorded(1036)] });
  assert.equal((await open())!.recorded!.visit, uuid(60));
  start({ on: ["can-go-today", "stock-reasons"], orders }); assert.equal(await open(), null, "switched off");
  start({ on: threeOn, orders, released: "" }); assert.equal(await open(), null); assert.equal(fake.calls.length, 0, "not released: nothing is asked");
});

const catalogue = (id: string, over: object = {}) => ({ product: { id }, variants: [{ category: "", colour: "Olive", size: "M", fabric: "", price: 749, stock: {} }, { category: "", colour: "Olive", size: "L", fabric: "", price: 749, stock: {} }], stock: { here: 3, elsewhere: 0, reserved: 0, label: "" },
  line: { name: "Trail Cap", code: "TC", unit: "pcs", rate: 749, priceKnown: true, hsn: "", taxReviewRequired: false, variant: "", priceOrigin: "Preset", ...over } }) as any;
const boot = { user: { id: userId, role: "staff" }, business: { id: business, name: "Synthetic" }, entities: [{ id: entity, name: "Main", gstin: "27AAACF1234A1Z3", default_godown_id: "here" }], locations: [{ id: "here", name: "Shop", company_entity_id: entity }], activeEntityId: entity };
const ready = (over: object = {}, items: object[] = [{}]) => ({ order: { id: "1036", gid: gid(1036), name: "#1036", payment: "Paid", sentAt: ago(1), total: 749, currency: "INR", moreLines: false }, unmatched: [], recorded: null, draft: null, canMatch: true,
  items: items.map((one, n) => ({ id: "l" + n, name: "Trail Cap", quantity: 1, total: 749, item: olive, options: { size: "M" }, here: 2, unsure: 0, ...one })), ...over }) as any;
const make = (sale: any, price = false, found = [catalogue(olive)]) => saleOfOrder(sale, { document: newSaleDocument(boot, userId), items: found, line: catalogueLine, operator: "Staff", now: new Date(), price });

test("3 · the draft is an ordinary sale: no customer, no payment, no piece chosen, and it says which order it is for", () => {
  const visit = make(ready()), h = visit.document.h, [first] = visit.document.lines;
  assert.deepEqual([visit.status, visit.revision, visit.payments, visit.view, h.party, h.customer_name, h.mobile], ["active", 0, [], "bill", "", undefined, undefined]);
  assert.deepEqual([h.online_order_id, h.online_order_name, h.online_order_items, h.draft_state, h.draft_name], [gid(1036), "#1036", olive, "parked", "Online order #1036"]);
  assert.deepEqual([first.pid, first.qty, first.rate, first.requestedSize, first.stockId, first.priceOverridden], [olive, 1, 749, "M", undefined, undefined], "at the shop's own price it is an ordinary line, which any staff may sell");
  assert.match(saleTax(visit.document).issues[0], /Confirm pickup or delivery/, "GST is never worked out as if the buyer had come to the counter");
});

test("3 · the price paid online is kept, and another price still needs a manager as in Sell", () => {
  const visit = make(ready({}, [{ quantity: 2, total: 1298 }]));
  assert.deepEqual([visit.document.lines[0].rate, visit.document.lines[0].qty, visit.document.lines[0].priceOverridden], [649, 2, true]);
  assert.equal(make(ready(), true).document.lines[0].priceOverridden, true, "for a manager the label on the piece does not change what was paid");
  assert.deepEqual([make(ready({ order: { ...ready().order, currency: "USD" } }, [{ total: 20 }]), true).document.lines[0].rate], [749], "nothing is converted");
  assert.equal(itemsTotal(ready({}, [{ quantity: 3, total: 1000 }])), 999.99, "what the bill will really come to");
});

test("3 · nothing is made from an order that has its sale, has no matched item, or whose item cannot be read", () => {
  assert.throws(() => make(ready({ recorded: { visit: uuid(60), at: ago(1) } })), /already recorded/);
  assert.throws(() => make(ready({}, [])), /matched/);
  assert.throws(() => make(ready(), false, []), /could not be opened/);
  assert.equal(openSale("new", "#1036", null), "/sales?visit=new");
  assert.equal(openSale("new", "#1036", "open"), "/sales?visit=open&resumeDraft=new&resumeName=online+order+%231036", "a cart already open is put aside by Sell's own question");
});

const pair = (product: string, title: string, here: number | null, available: number, waiting = 0, size: string | null = "M") => ({ row: { product, title, options: { size: "M" }, size, colour: null, available, waiting }, units: here === null ? [] : [unit(product, "here", here)] });
const why = async (pairs: ReturnType<typeof pair>[], more: Setup = {}, role = "owner") => { start({ on: ["stock-reasons"], stock: pairs.map(one => one.row), units: pairs.flatMap(one => one.units), ...more }); return Object.fromEntries((await ask("stock_differences", { items: [olive, sand, slate].join(",") }, role)).map(one => one.kind === "reason" ? [one.item, one.text] : ["?", "?"])); };
test("5 · the likely reason, in an owner's words, with the other two agents off", async () => {
  const pairs = [pair(olive, "Olive", 8, 10), pair(sand, "Rust", 6, 5), pair(slate, "Slate", 0, 3)];
  const more: Setup = { orders: [sent(1036, [line("a", "v-sand")])], counter: [{ product: olive, size: "M", colour: null, pieces: 2 }, { product: olive, size: "L", colour: null, pieces: 9 }] };
  assert.deepEqual(await why(pairs, more), { [olive]: "Likely: 2 sold in the shop since Shopify was last right.", [sand]: "Likely: 1 sent on order #1036, and no sale is recorded.", [slate]: "No piece here. Shopify still sells 3." });
  assert.deepEqual(await why(pairs, more, "admin"), await why(pairs, more));
  for (const role of ["manager", "sales", "staff"]) assert.deepEqual(await why(pairs, more, role), {}, "the screen is for an owner or admin, and so is this: " + role);
});

test("5 · nothing when no reason fits", async () => {
  const fewer = [pair(sand, "Rust", 6, 5)];
  assert.deepEqual(await why(fewer, { orders: [sent(1036, [line("a", "v-sand")])], sales: [recorded(1036)] }), {}, "its sale was recorded");
  assert.deepEqual(await why(fewer, { orders: [sent(1036, [line("a", "v-sand", 3)])] }), {}, "more were sent than are missing");
  assert.deepEqual(await why(fewer, { orders: [sent(1036, [line("a", "v-sand")], { cancelled_at: ago(1) }), sent(1037, [line("a", "other")])] }), {}, "cancelled, and not matched");
  assert.deepEqual(await why([pair(sand, "Rust", 6, 4, 1)], { orders: [order(1038, [line("a", "v-sand", 2, 1)], { fulfilment_status: "PARTIALLY_FULFILLED" })] }), { [sand]: "Likely: 1 sent on order #1038, and no sale is recorded." }, "the part that was sent");
  assert.deepEqual(await why([pair(olive, "Olive", 8, 10, 0, null)], { counter: [{ product: olive, size: "M", colour: null, pieces: 1 }, { product: olive, size: null, colour: null, pieces: 5 }] }), {}, "fewer were sold than differ, and five do not say their size");
  assert.deepEqual(await why([pair(olive, "Olive", 8, 8), pair(sand, "Never counted", null, 4)]), {}, "no difference, and an item nobody counted");
  const row = { item: olive, name: "x", threadflo: 9, shopify: 5, waiting: 0, kind: "fewer" as const, by: 4 };
  assert.equal(likely(row, { sent: [{ order: "#1", pieces: 1 }, { order: "#2", pieces: 1 }], sold: 0 }), "Likely: 2 of the 4 sent on orders #1 and #2, and no sale is recorded.");
});

test("with its own switch off each says nothing, whatever the others are", async () => {
  const setup = { orders: [sent(1036, [line("a", "v-olive")]), order(1041, [line("a", "v-olive")])], units: [unit(olive, "here", 1)] };
  start({ ...setup, on: ["stock-reasons"] });
  assert.deepEqual(await ask("online_orders", { view: "done", orders: "1036" }), []); assert.deepEqual(await ask("online_orders", { view: "to_send", orders: "1041" }), []);
  start({ ...setup, on: ["can-go-today", "sale-not-recorded"] });
  assert.deepEqual(await ask("stock_differences", { items: olive }), []);
});
