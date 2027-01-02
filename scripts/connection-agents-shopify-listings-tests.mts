/**
 * The little more read from Shopify, and agents 4, 6, 7 and 8 on it. A made-up shop and a made-up database; no network.
 *   node --import tsx --test scripts/connection-agents-shopify-listings-tests.mts
 */
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { test } from "node:test";
import { actor, business, entity, installFakeDatabase, noTokensRead, stores, otherBusiness } from "./connection-agents/fake-db.mts";

const fake = installFakeDatabase(), stored = globalThis.fetch;
Object.assign(process.env, { PROVIDER_TOKEN_ENCRYPTION_KEY: randomBytes(32).toString("hex"), SHOPIFY_CLIENT_ID: "id", SHOPIFY_CLIENT_SECRET: "secret", SHOPIFY_REDIRECT_URI: "http://localhost:3000/api/integrations/shopify/callback", THREADFLO_SHOPIFY_COMMERCE: "1", THREADFLO_SHOPIFY_VARIANT_REVIEW: "1" });
// readNow writes its own news on the connection's row. Everything else goes to the made-up database as it is.
globalThis.fetch = (async (input: any, init: any = {}) => {
  const url = new URL(String(typeof input === "string" || input instanceof URL ? input : input.url));
  if (init.method === "PATCH" && url.pathname.endsWith("/provider_connections")) { Object.assign(fake.tables.provider_connections[0], JSON.parse(init.body)); return new Response(null, { status: 204 }); }
  return stored(input, init);
}) as typeof fetch;

const { readNow } = await import("../lib/integrations/providers/shopify");
const { seal } = await import("../lib/integrations/providers/store");
const { ORDERS_QUERY, STILL_THERE_QUERY, VARIANTS_QUERY } = await import("../lib/integrations/shopify/commerce-read");
const extras = await import("../lib/integrations/shopify/commerce-extras");
const { linesFor, viewFor, listFor } = await import("../lib/server/connection-agents/index");
const { MODULES } = await import("../lib/server/connection-agents/modules");
const { lacking } = await import("../lib/server/connection-agents/agents/listing-check");
const { ordersWords, reasonWords } = await import("../lib/server/connection-agents/agents/return-reasons");

const shop = "example-caps.myshopify.com", BASE = ["read_products", "read_orders", "read_locations", "read_inventory"];
const money = (amount: string) => ({ shopMoney: { amount, currencyCode: "INR" } }), none = { pageInfo: { hasNextPage: false }, nodes: [] as any[] }, minute = 60_000, iso = (ms: number) => new Date(ms).toISOString();
const T = Date.now() - 2 * 3_600_000;
// Made-up people, put where Shopify would put them, to prove they go nowhere.
const PERSON = { name: "Madeup Customer", email: "madeup.customer@sample.invalid", phone: "+91 90000 43211", address: "12 Invented Lane, Nowhere 999999", note: "Please ring Madeup Customer" };
const person = { customer: PERSON, email: PERSON.email, phone: PERSON.phone, shippingAddress: { address1: PERSON.address, name: PERSON.name }, note: PERSON.note };
const nobody = (text: string, where: string) => { for (const word of ["Madeup", "sample.invalid", "90000", "43211", "Invented Lane", "999999", "Please ring"]) assert.ok(!text.includes(word), `${where} holds ${word}`); };
const line = (id: string, toSend: number, over = {}) => ({ id, title: "Ridge Cap", variantTitle: "Sand", sku: "CAP-1", quantity: 1, currentQuantity: 1, unfulfilledQuantity: toSend, variant: { id: "v1" }, discountedTotalSet: money("899.00"), ...over });
const order = (n: number, status: string, over = {}) => ({ id: `gid://shopify/Order/${n}`, name: `#${n}`, createdAt: iso(T), processedAt: iso(T), updatedAt: iso(T + n), cancelledAt: null, test: false, displayFinancialStatus: "PAID", displayFulfillmentStatus: status,
  currencyCode: "INR", paymentGatewayNames: ["razorpay"], currentTotalPriceSet: money("899.00"), totalOutstandingSet: money("0"), lineItems: { ...none, nodes: [line(`l${n}`, status === "FULFILLED" ? 0 : 1)] }, ...person, ...over });
const sent = { id: "gid://shopify/Order/1036", ...person, fulfillments: [{ status: "SUCCESS", createdAt: iso(T), originAddress: PERSON.address, trackingInfo: [{ number: " 12345678901234 ", company: "Delhivery" }, { number: "12345678901234", company: "Delhivery" }, { number: null, company: "x" }] }, { status: "CANCELLED", createdAt: iso(T), trackingInfo: [{ number: "GONE1", company: null }] }] };
const backLine = (id: string, over = {}) => ({ id, quantity: 1, returnReason: "SIZE_TOO_SMALL", returnReasonDefinition: null, customerNote: PERSON.note, returnReasonNote: PERSON.note, fulfillmentLineItem: { lineItem: { id: "l1036", variant: { id: "v1" } } }, ...over });
const back = { id: "gid://shopify/Order/1036", ...person, returns: { nodes: [{ id: "r1", status: "CLOSED", createdAt: iso(T), returnLineItems: { nodes: [backLine("rl1"), backLine("rl2", { returnReasonDefinition: { handle: "too-tight", name: "Too tight" } }), backLine("rl3", { fulfillmentLineItem: undefined })] } },
  { id: "r2", status: "REQUESTED", createdAt: iso(T), returnLineItems: { nodes: [backLine("rl4")] } }, { id: "r3", status: "DECLINED", createdAt: iso(T), returnLineItems: { nodes: [backLine("rl5")] } }] } };
const asked = [{ key: "Text", value: "SAMPLE" }, { key: "_app_token", value: "hidden" }, { key: "Phone", value: PERSON.phone }, { key: "Thread", value: `Gold, ask ${PERSON.email} or ${PERSON.phone}` }, { key: "Empty", value: null }];

let questions: { name: string; variables: any }[] = [], saves: { name: string; args: any }[] = [], refuse: string[] = [];
const http = (async (_url: any, init: any) => {
  const { query, variables } = JSON.parse(init.body), name = /^query (\w+)/.exec(query)![1];
  assert.doesNotMatch(query, /\bmutation\b/);
  questions.push({ name, variables });
  if (refuse.includes(name)) return Response.json({ data: null, errors: [{ message: "Access denied", extensions: { code: "ACCESS_DENIED" } }] });
  const pick = (all: any[]) => ({ nodes: variables.ids.map((id: string) => all.find(one => one.id === id) ?? null) });
  const data: Record<string, () => unknown> = {
    ThreadfloConnectionCheck: () => ({ shop: { name: "Example caps", myshopifyDomain: shop, currencyCode: "INR" }, productsCount: { count: 1 }, locations: { nodes: [] } }),
    ThreadfloOrders: () => ({ orders: { ...none, nodes: [order(1036, "FULFILLED"), order(1040, "UNFULFILLED"), order(1041, "UNFULFILLED", { cancelledAt: iso(T) })] } }),
    ThreadfloVariants: () => ({ productVariants: none }),
    ThreadfloTracking: () => pick([sent]), ThreadfloCustom: () => pick([{ id: "gid://shopify/Order/1040", ...person, lineItems: { nodes: [{ id: "l1040", customAttributes: asked }, { id: "other", customAttributes: asked }] } }]),
    ThreadfloReturned: () => pick([{ id: "gid://shopify/Order/1036", returnStatus: "RETURNED" }]), ThreadfloReturns: () => pick([back]),
    ThreadfloSoldOut: () => ({ productVariants: { ...none, nodes: [{ id: "v1", inventoryQuantity: 0, inventoryPolicy: "DENY", inventoryItem: { tracked: true }, product: { id: "p1" } }, { id: "v2", inventoryQuantity: 0, inventoryPolicy: "CONTINUE", inventoryItem: { tracked: true }, product: { id: "p1" } }, { id: "v3", inventoryQuantity: 0, inventoryPolicy: "DENY", inventoryItem: { tracked: false }, product: { id: "p1" } }] } }),
    ThreadfloListings: () => ({ products: { ...none, nodes: [{ id: "p1", status: "ACTIVE", description: " A cap. ", media: { ...none, nodes: [{ mediaContentType: "IMAGE" }, { mediaContentType: "VIDEO" }] } }] } }),
    ThreadfloProductPages: () => ({ products: { ...none, nodes: [{ id: "p1", handle: "Trail-Cap", onlineStoreUrl: "https://www.example-caps.in/products/trail-cap" }, { id: "p2", handle: "hidden", onlineStoreUrl: null }] } }),
  };
  return Response.json({ data: data[name]() });
}) as typeof fetch;
const save = async (name: string, args: any) => { saves.push({ name, args }); return name === "channel_orders_to_check" || name === "channel_matches" ? [] : 1; };
const connection = (scopes = BASE) => ({ business_id: business, provider: "shopify", account_id: shop, account_name: "Example caps", access_ciphertext: seal("token"), refresh_ciphertext: null, access_expires_at: null, refresh_expires_at: null, granted_scope: scopes, last_read_at: null, last_read_summary: null as any, last_error: null, created_at: "2026-12-24T10:00:00+00:00" });
function start(released: string, on: string[] = [], scopes = BASE, tables: Record<string, any[]> = {}) {
  process.env.THREADFLO_CONNECTION_AGENTS = released;
  fake.reset({ provider_connections: [connection(scopes)], accounting_connections: [], meta_ads_connections: [], ...tables });
  fake.rpc.connection_agent_switches_of = () => Object.fromEntries(on.map(key => [key, { on: true }]));
  questions = []; saves = []; refuse = [];
}
const switchTo = (...on: string[]) => { fake.rpc.connection_agent_switches_of = () => Object.fromEntries(on.map(key => [key, { on: true }])); questions = []; saves = []; };
const read = (what: "all" | "orders" = "all") => readNow(business, http, save, what);
const summary = () => fake.tables.provider_connections[0].last_read_summary;
const names = () => questions.map(one => one.name), saved = (name: string) => saves.filter(one => one.name === name).map(one => one.args);
const OWN = ["ThreadfloTracking", "ThreadfloCustom", "ThreadfloReturned", "ThreadfloReturns", "ThreadfloSoldOut", "ThreadfloListings", "ThreadfloProductPages"];

test("the questions asked today are today's, to the letter, and each new one only reads", () => {
  const hash = (text: string) => createHash("sha256").update(text).digest("hex");
  // Of the queries as they were on main at 80846972. A change to one of them is a change for every shop, not only for these agents.
  assert.deepEqual([ORDERS_QUERY, VARIANTS_QUERY, STILL_THERE_QUERY].map(hash), ["6a6489f9522cc03fa5bd1ddcadf495e0d70218ff499c119c564c5a88f3219d38", "89d771964da78c0c0b6e59f613b0431af5e6d0efc59380d47a10ce59e57b52e5", "414504560c733e9080aebbb9f4613dae49057191594845f3f93b34a4b94f2251"]);
  const all = [extras.TRACKING_QUERY, extras.CUSTOM_QUERY, extras.RETURNED_QUERY, extras.RETURNS_QUERY, extras.SOLD_OUT_QUERY, extras.LISTINGS_QUERY, extras.PAGES_QUERY];
  assert.deepEqual(Object.keys(extras).filter(key => key.endsWith("_QUERY")).length, all.length, "every query is looked at here");
  for (const query of all) {
    assert.match(query, /^query \w+\(/);
    assert.equal(query.split("{").length, query.split("}").length);
    assert.doesNotMatch(query, /mutation|customerNote|returnReasonNote|\bcustomer\b|email|phone|address|\bnote\b|\burl\b|firstName|lastName/i);
  }
});

test("while none of these agents is on, the reading is exactly today's", async () => {
  const run = async (released: string, on: string[]) => { start(released, on); await read(); const first = [names(), plain(saves), Object.keys(summary()).sort()]; questions = []; saves = []; await read("orders"); return [first, names(), plain(saves), Object.keys(summary()).sort()]; };
  // Times and run numbers differ from one read to the next. Nothing else may.
  const plain = (value: unknown) => JSON.parse(JSON.stringify(value).replace(/read:[0-9a-f-]{36}/g, "run").replace(/"p_(observed_at|before|checked_at)":"[^"]*"/g, '"p_$1":"t"'));
  const off = await run("", []);
  assert.equal(fake.calls.filter(call => !call.path.includes("provider_connections")).length, 0, "and the database is asked nothing new");
  assert.deepEqual(off, await run(business, []), "released, and nothing switched on");
  assert.deepEqual(off, await run(business, ["orders-need-you", "can-go-today"]), "other agents on");
  const [[asks, kept, keys]] = off as any;
  assert.deepEqual(asks, ["ThreadfloConnectionCheck", "ThreadfloOrders", "ThreadfloVariants"]);
  assert.deepEqual(keys, ["catalogueAskedAt", "catalogueComplete", "currency", "locations", "ordersComplete", "ordersFailed", "ordersLeft", "ordersReadAt", "ordersUpTo", "products", "variants"]);
  const [first] = kept.find((one: any) => one.name === "record_channel_orders").args.p_orders;
  assert.deepEqual(first, { id: "gid://shopify/Order/1036", name: "#1036", placedAt: iso(T), updatedAt: iso(T + 1036), cancelledAt: null, isTest: false, financialStatus: "PAID", fulfilmentStatus: "FULFILLED", currency: "INR", total: "899.00", outstanding: "0", paymentMethods: ["razorpay"],
    lines: [{ id: "l1036", title: "Ridge Cap", option: "Sand", sku: "CAP-1", variant: "v1", quantity: 1, toSend: 0, total: "899.00" }], linesComplete: true });
});

test("tracking numbers come for anyone who follows Delhivery parcels, and nothing else does", async () => {
  start(business, ["follow-parcels"]); fake.tables.provider_connections.push({ ...connection(), provider: "delhivery", account_id: "Example Caps" });
  await read();
  assert.deepEqual(names().filter(name => OWN.includes(name)), ["ThreadfloTracking"]);
  assert.deepEqual(questions.find(one => one.name === "ThreadfloTracking")!.variables.ids, ["gid://shopify/Order/1036"], "sent orders only");
  assert.deepEqual(saved("record_channel_orders")[0].p_orders.map((one: any) => one.tracking), [[{ number: "12345678901234", company: "Delhivery", at: iso(T) }], [], []], "a cancelled parcel is not followed");
});

test("what was asked for is kept for orders still to send, and without what could reach a person", async () => {
  start(business, ["custom-orders"]); await read();
  assert.deepEqual(questions.find(one => one.name === "ThreadfloCustom")!.variables.ids, ["gid://shopify/Order/1040"], "not the sent one, not the cancelled one");
  assert.deepEqual(saved("record_channel_custom_lines").map(one => one.p_orders), [[{ id: "gid://shopify/Order/1040", lines: [{ id: "l1040", asked: [{ name: "Text", value: "SAMPLE" }, { name: "Thread", value: "Gold, ask … or …" }], cut: true }] }], []]);
  const { askedFor, plainWords, MOST_ASKED } = extras, one = (key: string, value: string | null) => askedFor([{ key, value }]);
  assert.equal(askedFor([]), null);
  for (const key of ["_x", " _hidden", "", "Phone number", "E-mail", "WhatsApp", "Delivery address", "PIN code"]) assert.equal(one(key, "value"), null, key);
  assert.equal(one("Text", "  "), null);
  assert.deepEqual(one("Name to print", "AARAV"), { asked: [{ name: "Name to print", value: "AARAV" }], cut: false });
  const many = askedFor(Array.from({ length: 14 }, (_, i) => ({ key: "Box " + i, value: "x" })))!; assert.deepEqual([many.asked.length, many.cut], [MOST_ASKED, true]);
  const long = plainWords("अ".repeat(500)); assert.deepEqual([[...long.text].length, long.cut], [200, true]);
  for (const [written, kept] of [["Call 900000", "Call …"], ["90000 00001", "…"], ["+91-90000-00001 ok", "… ok"], ["९०००००", "…"], ["Date 12.11.2026", "Date 12.11.2026"], ["No. 12345", "No. 12345"], ["a@sample.invalid", "…"], ["See https://files.sample.invalid/p/1.png now", "See … now"], ["Left\nside", "Left side"]] as const) assert.equal(plainWords(written).text, kept, written);
});

test("an agent switched on later gets the last 60 days once, then only what changed", async () => {
  const since = () => questions.find(one => one.name === "ThreadfloOrders")!.variables.filter.match(/'(.*)'/)[1], days = (text: string) => Math.round((Date.now() - Date.parse(text)) / 86_400_000);
  start(business); await read(); questions = []; await read("orders"); assert.equal(days(since()), 0);
  switchTo("custom-orders"); await read("orders"); assert.deepEqual([days(since()), summary().also], [60, "custom+tracking"]);
  questions = []; await read("orders"); assert.equal(days(since()), 0, "once is enough");
  switchTo("custom-orders", "follow-parcels"); await read("orders"); assert.equal(days(since()), 0, "nothing new to bring");
  switchTo(); await read("orders"); assert.deepEqual([summary().also, saved("forget_channel_custom_lines").length], [undefined, 0], "the switch itself removes the words in the database");
  switchTo("custom-orders"); await read("orders"); assert.equal(days(since()), 60);
  process.env.THREADFLO_CONNECTION_AGENTS = ""; switchTo(); await read("orders"); assert.equal(saved("forget_channel_custom_lines").length, 1, "Threadflo took it back: the words go at the next read");
});

test("returns are read only when Shopify gave the permission, and never cost the shop its orders", async () => {
  start(business, ["return-reasons"]); await read(); assert.ok(!names().some(name => name.startsWith("ThreadfloReturn")), "not asked without read_returns");
  start(business, ["custom-orders"], [...BASE, "read_returns"]); await read(); assert.ok(!names().some(name => name.startsWith("ThreadfloReturn")), "nor for anyone else");
  start(business, ["return-reasons"], [...BASE, "read_returns"]); await read();
  assert.deepEqual(saved("record_channel_return_reasons").map(one => one.p_orders), [[{ id: "gid://shopify/Order/1036", returns: [
    { id: "rl1", line: "l1036", variant: "v1", reason: "SIZE_TOO_SMALL", name: "Size was too small", quantity: 1, at: iso(T) }, { id: "rl2", line: "l1036", variant: "v1", reason: "too-tight", name: "Too tight", quantity: 1, at: iso(T) }] }]], "not one only asked for, nor declined, nor of no known item");
  start(business, ["return-reasons"], [...BASE, "read_returns"]); refuse = ["ThreadfloReturns"]; await read();
  const row = fake.tables.provider_connections[0]; assert.deepEqual([row.last_error, summary().ordersFailed, summary().returnsFailed, summary().also, saved("record_channel_orders").length], [null, false, true, "tracking", 1]);
  questions = []; await read("orders"); assert.ok(Date.now() - Date.parse(questions.find(one => one.name === "ThreadfloOrders")!.variables.filter.match(/'(.*)'/)[1]) < 86_400_000, "not all 60 days every quarter of an hour");
  refuse = []; await read("all"); assert.deepEqual([summary().returnsFailed, summary().also], [undefined, "returns+tracking"]);
});

test("listing facts: only photos counted, sold out only when Shopify will not sell it, the words of a description not kept", async () => {
  start(business, ["listing-check"]); await read();
  assert.deepEqual(saved("record_channel_listings").map(one => [one.p_complete, one.p_listings]), [[false, [{ id: "p1", status: "ACTIVE", photos: 1, descriptionLength: 6, soldOut: ["v1"] }]], [true, []]]);
  // Its row opens the product's page, so where that is gets read for it too, and not for the agents that do not need it.
  assert.deepEqual(saved("record_channel_product_pages").map(one => [one.p_complete, one.p_pages]), [[false, [{ id: "p1", handle: "trail-cap", host: "example-caps.in" }]], [true, []]]);
  questions = []; await read("orders"); assert.ok(!names().includes("ThreadfloListings") && !names().includes("ThreadfloProductPages"), "once a day, with the products");
  start(business, ["listing-check"]); refuse = ["ThreadfloListings"]; await read(); assert.deepEqual([summary().listingsFailed, fake.tables.provider_connections[0].last_error, saved("record_channel_listings")], [true, null, []], "what was known stays, and the rest was read");
  const film = Array.from({ length: 10 }, (_, i) => ({ mediaContentType: i ? "VIDEO" : "IMAGE" }));
  assert.equal(extras.listingRow({ id: "p", status: "ACTIVE", description: "", media: { pageInfo: { hasNextPage: true }, nodes: film } }, []).photos, null, "not all looked at: not known, which is not one");
});

test("a customer in Shopify's answer reaches neither the store nor the connection's own row", async () => {
  start(business, ["custom-orders", "return-reasons", "listing-check", "not-on-website"], [...BASE, "read_returns"]); await read();
  assert.ok(OWN.every(name => names().includes(name)), "everything was read");
  nobody(JSON.stringify(saves), "the store"); nobody(JSON.stringify(summary()), "the connection"); nobody(JSON.stringify(fake.calls), "the database");
  nobody(JSON.stringify(questions), "a question");
});

// --- The agents ---
const gid = "gid://shopify/Order/1040", now = Date.now(), twoDays = iso(now - 2 * 86_400_000);
const held = (over = {}) => ({ business_id: business, provider: "shopify", provider_account_id: shop, external_order_id: gid, order_name: "#1040", placed_at: twoDays, cancelled_at: null, gone_at: null, is_test: false, financial_status: "PAID", fulfilment_status: "UNFULFILLED", currency: "INR", total: "899.00", outstanding: "0", payment_methods: [], lines_complete: true,
  lines: [{ id: "l1040", title: "Ridge Cap", option: "Sand", sku: null, variant: "v1", quantity: 1, toSend: 1, total: "899.00" }], ...over });
const words = { business_id: business, provider: "shopify", provider_account_id: shop, external_order_id: gid, line_id: "l1040", asked: [{ name: "Text", value: "SAMPLE WORDS" }, { name: "Text", value: "TWO" }, { name: "Side", value: "Left" }], cut: false };
const lines = (slot: any, params = {}, who = actor()) => linesFor(who, slot, entity, new URLSearchParams(params), MODULES, stores), view = (key: string, name: string, params = {}, who = actor(), places = stores) => viewFor(who, key, name, new URLSearchParams(params), null, MODULES, places);

test("4 · custom orders: a row on Jobs, a list, and the words on one page only", async () => {
  start(business, ["custom-orders"], BASE, { channel_orders: [held()], channel_custom_lines: [words, { ...words, provider_account_id: "other.myshopify.com", asked: [{ name: "x", value: "other shop" }] }] });
  let waiting = [{ id: gid, name: "#1040", placedAt: twoDays, lines: ["l1040"] }, { id: "gid://shopify/Order/1042", name: "#1042", placedAt: iso(now), lines: ["a", "b"] }];
  fake.rpc.channel_custom_orders = body => { assert.deepEqual(body, { p_business: business, p_account: shop }); return waiting; };
  const jobs = await lines("jobs"), onOrder = await lines("online_order", { id: "1040" }), list = await view("custom-orders", "list"), listed = await listFor(actor(), "shopify", MODULES, stores);
  assert.deepEqual(jobs, [{ kind: "row", title: "2 custom orders to make", detail: "Oldest ordered 2 days ago", href: "/more/integrations/tells/view?agent=custom-orders&view=list", agent: "custom-orders" }]);
  assert.deepEqual(onOrder.map((one: any) => [one.title, one.detail]), [["Made to order", "See what was asked for"]]);
  assert.deepEqual(await lines("online_order", { id: "1" }), []);
  assert.deepEqual(list!.sections[0].rows!.map(row => [row.title, row.detail]), [["#1040", "1 custom item · ordered 2 days ago"], ["#1042", "2 custom items · ordered today"]]);
  assert.equal(listed.find(one => one.key === "custom-orders")!.count, "2 to make");
  assert.ok(!JSON.stringify([jobs, onOrder, list, listed]).includes("SAMPLE WORDS") && !fake.calls.some(call => call.path.includes("channel_custom_lines")), "no list shows the words, and none asks for them");
  const page = await view("custom-orders", "order", { id: "1040" });
  assert.deepEqual([page!.title, page!.status, page!.sections[0].rows, page!.sections[1]], ["Order #1040", "To make · Paid", [{ title: "Ridge Cap · Sand · Custom", detail: "1 pc", value: "₹899" }], { heading: "What was asked for", values: [["Text", "SAMPLE WORDS"], ["Text (2)", "TWO"], ["Side", "Left"]] }]);
  assert.match(page!.bottom!, /^Read from the order in Shopify\. Threadflo does not start the job\. You do\.$/);
  assert.equal((page!.actions![0] as any).href, `/production/job-issue?entity=${entity}`, "the existing screen, with nothing filled in, so opening it saves nothing");
  assert.equal(await view("custom-orders", "order", { id: "1040" }, actor("staff"), async () => []), null, "someone who works in no store cannot see online orders, so not this either");
  assert.equal(await view("custom-orders", "order", { id: "nonsense" }), null);
  fake.tables.channel_custom_lines[0].cut = true; assert.match((await view("custom-orders", "order", { id: "1040" }))!.bottom!, /^Some of it is left out/);
  for (const gone of [{ cancelled_at: iso(now) }, { fulfilment_status: "FULFILLED" }, { gone_at: iso(now) }]) { fake.tables.channel_orders = [held(gone)]; assert.equal(await view("custom-orders", "order", { id: "1040" }), null, JSON.stringify(gone)); }
  waiting = []; assert.deepEqual(await lines("jobs"), []);
  fake.broken.add("channel_custom_lines"); await assert.rejects(view("custom-orders", "order", { id: "1040" }), (error: Error) => !/SAMPLE|TWO/.test(error.message));
  process.env.THREADFLO_SHOPIFY_COMMERCE = ""; try { assert.deepEqual([await lines("jobs"), await view("custom-orders", "list")], [[], null], "where online orders are off, so is this"); } finally { process.env.THREADFLO_SHOPIFY_COMMERCE = "1"; }
  assert.ok(noTokensRead(fake));
});

test("6 · not on your website: silent until something is matched, and claims only that", async () => {
  start(business, ["not-on-website"]);
  let answer: any = { matched: 0, unmatched: 40, items: 3, pieces: 14, rows: [] };
  fake.rpc.channel_unlisted_items = body => { assert.deepEqual([body.p_business, body.p_account, body.p_entity], [business, shop, entity]); return answer; };
  assert.deepEqual(await lines("items"), [], "nothing matched: every item would be listed"); assert.match((await view("not-on-website", "list"))!.top!, /Match some Shopify products/);
  answer = { matched: 9, unmatched: 2, items: 2, pieces: 6, rows: [{ id: "i1", title: "Cotton kurta", colour: "Navy", size: "M", pieces: 4, photo: true }, { id: "i2", title: "Printed dupatta", colour: null, size: null, pieces: 2, photo: false }] };
  assert.deepEqual((await lines("items")).map((one: any) => [one.title, one.detail, one.value]), [["6 pieces are not on your website", "Finished, in the shop, no listing matched", undefined]]);
  const list = (await view("not-on-website", "list"))!;
  assert.deepEqual(list.sections[0].rows, [{ title: "Cotton kurta · Navy / M", detail: "4 pcs in the shop · has a photo", href: "/more/products/i1" }, { title: "Printed dupatta", detail: "2 pcs in the shop · needs a photo", href: "/more/products/i2" }]);
  assert.equal(list.top, "Finished pieces in the shop that no Shopify listing is matched to. 2 choices in Shopify are not matched yet, so some of these may be there already.");
  assert.deepEqual([list.actions!.map(one => one.label), (await view("not-on-website", "list", {}, actor("staff")))!.actions], [["Match products"], undefined]);
  answer = { ...answer, items: 0, pieces: 0, rows: [] }; assert.deepEqual(await lines("items"), []);
});

test("7 · listing check: each finding is something that was read, and a whole listing says nothing", async () => {
  const choices = ["L", "XL", "XXL"].map((size, i) => ({ id: "v" + i, options: { colour: "Maroon", size } })), listing = (over = {}) => ({ id: "p1", status: "ACTIVE", photos: 4, descriptionLength: 120, soldOut: [] as string[], observedAt: iso(now), title: "Maroon lehenga set", choices, ...over });
  for (const [over, said] of [[{}, ""], [{ photos: 1, descriptionLength: 0, soldOut: ["v1"] }, "one photo · no description · XL sold out"], [{ photos: 0 }, "no photos"], [{ photos: 2, soldOut: ["v1", "v2"] }, "two photos · XL and XXL sold out"], [{ photos: 3 }, ""], [{ photos: null }, ""],
    [{ soldOut: ["v0", "v1", "v2"] }, "sold out"], [{ status: "DRAFT", soldOut: ["v0"] }, "still a draft"], [{ status: "ARCHIVED" }, "archived in Shopify"], [{ status: "UNLISTED", soldOut: ["v1"] }, "XL sold out"], [{ soldOut: ["v0"], choices: [{ id: "v0", options: { title: "Default Title" } }] }, "sold out"]] as const)
    assert.equal(lacking(listing(over)).join(" · "), said, JSON.stringify(over));
  start(business, ["listing-check"], BASE, { channel_product_pages: [] }); let answer = [listing({ photos: 1 })];
  fake.rpc.channel_listings_of = body => { assert.deepEqual([body.p_item, body.p_entities], [entity, [entity]]); return answer; };
  assert.deepEqual(await lines("item", { product: entity }), [{ kind: "row", title: "Online listing", detail: "One photo", agent: "listing-check" }]);
  answer = [listing()]; assert.deepEqual(await lines("item", { product: entity }), []); answer = []; assert.deepEqual(await lines("item", { product: entity }), [], "not matched, or not read yet: nothing is claimed");
  assert.deepEqual(await lines("item", { product: "x" }), []);
  // Its page on the shop's website, once its address was read. The shop's own Shopify address leads there whether or not the website is set up with "www.".
  const page = (over: object = {}) => ({ business_id: business, provider: "shopify", provider_account_id: shop, external_product_id: listing().id, host: "example-caps.in", handle: "trail-cap", observed_at: listing().observedAt, ...over });
  const opens = async (rows: object[], over: object = {}) => { answer = [listing({ photos: 1, ...over })]; fake.tables.channel_product_pages = rows; const [row] = await lines("item", { product: entity }); return (row as any).href; };
  assert.equal(await opens([page()]), `https://${shop}/products/trail-cap`); assert.match(shop, /\.myshopify\.com$/);
  for (const [why, rows, over] of [["not read", [], {}], ["another shop's", [page({ provider_account_id: "another.myshopify.com" })], {}], ["another business's", [page({ business_id: otherBusiness })], {}], ["read long before the listing", [page({ observed_at: "2026-01-01T00:00:00Z" })], {}], ["a draft has no page", [page()], { status: "DRAFT" }]] as const) assert.equal(await opens([...rows], over), undefined, why);
  fake.broken.add("channel_product_pages"); assert.equal(await opens([page()]), undefined, "when it cannot be looked up, the row is still there");
});

test("8 · why pieces come back: beside the counter's reasons, and only with the permission", async () => {
  const row = (order: string, reason: string, name: string, over = {}) => ({ order, reason, name, quantity: 1, at: iso(now), product: entity, title: "Cotton kurta", options: { size: "M", colour: "Navy" }, ...over });
  start(business, ["return-reasons"]);
  assert.deepEqual(await lines("item_returns", { product: entity }), []); assert.match((await view("return-reasons", "list"))!.top!, /one more permission from Shopify.*has not asked for it yet/);
  assert.equal((await listFor(actor(), "shopify", MODULES, stores)).find(one => one.key === "return-reasons")!.count, "Needs one more permission");
  start(business, ["return-reasons"], [...BASE, "read_returns"]);
  fake.rpc.channel_return_reasons_of = body => { assert.ok(body.p_item === entity || body.p_item === null); return [row("#1020", "SIZE_TOO_SMALL", "Size was too small"), row("#1012", "too-tight", "Too tight"), row("#1013", "COLOR", "Color"), ...(body.p_item ? [] : [row("#1014", "quality", "Quality", { product: null, title: "Old kurta", options: {} })])]; };
  assert.deepEqual(await lines("item_returns", { product: entity }), [{ kind: "row", title: "Too small · said online", detail: "Navy / M · orders #1012 and #1020", value: "2 pcs", agent: "return-reasons" }, { kind: "row", title: "Colour · said online", detail: "Navy / M · order #1013", value: "1 pc", agent: "return-reasons" }]);
  assert.deepEqual((await view("return-reasons", "list"))!.sections[0].rows!.at(-1), { title: "Old kurta", detail: "Quality · order #1014", value: "1 pc" });
  assert.deepEqual([["SIZE_TOO_LARGE", "Size was too large"], ["UNWANTED", "Customer changed their mind"], ["DEFECTIVE", "Damaged or defective"], ["UNKNOWN", "Unknown"], ["comfort", "Comfort"]].map(([code, name]) => reasonWords(code, name)), ["Too big", "Changed their mind", "Damaged or defective", "No reason chosen", "Comfort"]);
  assert.equal(ordersWords(["#1", "#2", "#3", "#4", "#5", "#5"]), "orders #1, #2, #3 and 2 more");
  assert.ok(noTokensRead(fake));
});
