/** Agents on a shop's connections, on the server: who is asked what, and that nothing is asked while they are off. A made-up database; no network. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { actor, business, entity, installFakeDatabase, noTokensRead, otherBusiness, otherEntity, stores, userId } from "./connection-agents/fake-db.mts";

const fake = installFakeDatabase();
const { agentStates, agentsForBootstrap, setAgent, SwitchError } = await import("../lib/server/connection-agents/state");
const { linesFor, viewFor, fileFor, listFor, pageFor } = await import("../lib/server/connection-agents/index");
const { MODULES } = await import("../lib/server/connection-agents/modules");
const { ordersOfParcels, orderRefs, parcelsOfOrders } = await import("../lib/server/connection-agents/parcels");
const { AuthError } = await import("../lib/server/auth");
type Mod = import("../lib/server/connection-agents/module").AgentModule;

const shop = "example-caps.myshopify.com";
const connections = (...providers: string[]) => providers.map(provider => ({ business_id: business, provider, account_id: provider === "shopify" ? shop : provider + "-1" }));
let switches: Record<string, { on: boolean; settings?: object }> = {};
function start(released: string, providers: string[], on: Record<string, { on: boolean; settings?: object }> = {}, tables: Record<string, any[]> = {}) {
  process.env.THREADFLO_CONNECTION_AGENTS = released;
  switches = on;
  fake.reset({ provider_connections: [...connections(...providers), { business_id: otherBusiness, provider: "razorpay", account_id: "someone-else" }], accounting_connections: [], meta_ads_connections: [], ...tables });
  fake.rpc.connection_agent_switches_of = body => { assert.equal(body.p_business, business); return switches; };
}
const keys = (states: { info: { key: string } }[]) => states.map(state => state.info.key);

test("while nothing is released, nothing is asked of the database", async () => {
  start("", ["shopify", "shiprocket"], { "failed-deliveries": { on: true } });
  assert.deepEqual((await agentStates(actor())).states, []);
  assert.equal(await agentsForBootstrap(actor()), null);
  assert.deepEqual(await linesFor(actor(), "online_orders", entity, new URLSearchParams(), MODULES, stores), []);
  assert.equal(await viewFor(actor(), "cash-owed", "list", new URLSearchParams(), null, MODULES, stores), null);
  assert.deepEqual(await listFor(actor(), "shiprocket", MODULES, stores), []);
  assert.equal(fake.calls.length, 0);
  start(otherBusiness, ["shiprocket"], { "failed-deliveries": { on: true } });
  assert.deepEqual((await agentStates(actor())).states, [], "another business being released changes nothing here");
  assert.equal(fake.calls.length, 0);
});

test("an agent exists only where it is released and one of its connections is there", async () => {
  start(business, ["shiprocket"], { "failed-deliveries": { on: true }, "can-go-today": { on: true } });
  const { states } = await agentStates(actor());
  assert.deepEqual(keys(states), ["failed-deliveries", "parcels-not-moving", "came-back", "cash-owed", "weight-charges", "risky-orders", "wallet-low", "sending-costs"], "Shopify is not connected, so its agents are not there, on or not");
  assert.deepEqual(keys(states.filter(state => state.on)), ["failed-deliveries"]);
  assert.deepEqual(states.find(state => state.info.key === "parcels-not-moving")!.settings, { pickupDays: 2, scanDays: 3 });
  start(`${business}:failed-deliveries+cash-owed`, ["shiprocket", "shopify"]);
  assert.deepEqual(keys((await agentStates(actor())).states), ["failed-deliveries", "cash-owed"]);
  assert.deepEqual(keys((await agentStates(actor("staff"))).states), ["failed-deliveries"], "what is about the shop's money is not there for staff");
  assert.deepEqual(await agentsForBootstrap(actor("staff")), { on: [], lists: [] }, "and staff are offered no list to open");
  assert.deepEqual(await agentsForBootstrap(actor()), { on: [], lists: ["shiprocket", "delhivery"] });
  assert.ok(noTokensRead(fake));
});

test("books and ads count as connected only when they are", async () => {
  start(business, [], {}, { accounting_connections: [{ business_id: business, provider: "zoho_books", status: "connected", provider_organization_id: "org-1" }, { business_id: otherBusiness, provider: "zoho_books", status: "connected", provider_organization_id: "org-2" }],
    meta_ads_connections: [{ business_id: business, ad_account_id: null }] });
  const found = await agentStates(actor());
  assert.deepEqual(keys(found.states), ["invoices-disagree", "bank-lines", "supplier-bills"], "an ads sign-in with no account chosen is not a connection");
  assert.equal(found.connected.get("zoho_books"), "org-1");
});

test("a database that cannot answer leaves everything off", async () => {
  start(business, ["shiprocket"], { "failed-deliveries": { on: true } });
  fake.broken.add("connection_agent_switches_of");
  assert.deepEqual((await agentStates(actor())).states, []);
  assert.equal(await agentsForBootstrap(actor()), null);
  start(business, ["shiprocket"], { "failed-deliveries": { on: true } });
  fake.broken.add("provider_connections");
  assert.deepEqual((await agentStates(actor())).states, [], "a connection that cannot be seen is treated as not there");
});

test("only an owner or admin switches one, and only one that exists for them", async () => {
  start(`${business}:parcels-not-moving+cash-owed`, ["shiprocket"]);
  const saved: any[] = [];
  fake.rpc.set_connection_agent = body => { saved.push(body); return null; };
  const refused = async (role: string, input: any, status: number) => assert.rejects(setAgent(actor(role), input), (error: any) => error instanceof SwitchError && error.status === status, JSON.stringify(input));
  await refused("manager", { key: "parcels-not-moving", on: true }, 403);
  await refused("staff", { key: "parcels-not-moving", on: true }, 403);
  await refused("owner", { key: "failed-deliveries", on: true }, 404);
  await refused("owner", { key: "can-go-today", on: true }, 404);
  await refused("owner", { key: "__proto__", on: true }, 404);
  await refused("owner", { key: "parcels-not-moving", on: "yes" }, 400);
  for (const settings of [[], "x", { scanDays: 0 }, { scanDays: 2.5 }, { scanDays: "4" }, { pickupDays: 99 }]) await refused("owner", { key: "parcels-not-moving", on: true, settings }, 400);
  assert.equal(saved.length, 0, "nothing refused was saved");
  assert.deepEqual(await setAgent(actor("admin"), { key: "parcels-not-moving", on: true, settings: { scanDays: 5, somethingElse: 1 } }), { key: "parcels-not-moving", on: true, settings: { pickupDays: 2, scanDays: 5 } });
  assert.deepEqual(await setAgent(actor(), { key: "cash-owed", on: false }), { key: "cash-owed", on: false, settings: { lateDays: 9 } });
  assert.deepEqual(saved, [{ p_business: business, p_user: userId, p_key: "parcels-not-moving", p_on: true, p_settings: { pickupDays: 2, scanDays: 5 } }, { p_business: business, p_user: userId, p_key: "cash-owed", p_on: false, p_settings: null }]);
  fake.broken.add("set_connection_agent");
  await refused("owner", { key: "cash-owed", on: true }, 503);
});

const row = (title: string) => ({ kind: "row" as const, title, detail: "d" });
test("only agents that are on are asked, each with its own numbers, and one failing hides only itself", async () => {
  start(business, ["shiprocket", "shopify"], { "failed-deliveries": { on: true }, "parcels-not-moving": { on: true, settings: { scanDays: 6 } }, "came-back": { on: true }, "can-go-today": { on: false } });
  const asked: string[] = [];
  const modules: Record<string, Mod> = {
    "can-go-today": { lines: { online_orders: async () => { asked.push("off"); return [row("never")]; } } },
    "came-back": { lines: { online_orders: async ctx => { asked.push("came-back"); assert.deepEqual([ctx.entity, ctx.entities, ctx.connected.get("shopify")], [entity, [entity], shop]); return [row("back")]; } } },
    "failed-deliveries": { lines: { online_orders: async (_ctx, params) => { asked.push("failed"); return [row("failed " + params.get("view"))]; }, online_order: async () => [row("elsewhere")] } },
    "parcels-not-moving": { lines: { online_orders: async ctx => { asked.push("moving"); assert.deepEqual(ctx.settings, { pickupDays: 2, scanDays: 6 }); throw Error("provider fell over"); } } },
  };
  const lines = await linesFor(actor(), "online_orders", entity, new URLSearchParams({ view: "done" }), modules, stores);
  assert.deepEqual(lines, [{ ...row("failed done"), agent: "failed-deliveries" }, { ...row("back"), agent: "came-back" }], "in the agents' own order, each named");
  assert.deepEqual(asked.sort(), ["came-back", "failed", "moving"]);
  await assert.rejects(linesFor(actor(), "online_orders", otherEntity, new URLSearchParams(), modules, stores), (error: any) => error instanceof AuthError && error.status === 403);
  assert.deepEqual(await linesFor(actor(), "jobs", entity, new URLSearchParams(), modules, stores), [], "a screen none of them speaks on");
});

test("an agent's own page opens only while it is on, and only a page it really has", async () => {
  start(business, ["shiprocket"], { "cash-owed": { on: true } });
  const modules: Record<string, Mod> = { "cash-owed": { count: async () => "3 late", views: { list: async () => ({ title: "Cash on delivery", sections: [] }) }, file: async (_ctx, view, file) => ({ title: `${view}:${file.name}`, sections: [] }) },
    "weight-charges": { views: { list: async () => ({ title: "never", sections: [] }) } } };
  const open = (key: string, view: string, role = "owner") => viewFor(actor(role), key, view, new URLSearchParams(), null, modules, stores);
  assert.equal((await open("cash-owed", "list"))?.title, "Cash on delivery");
  for (const [key, view] of [["weight-charges", "list"], ["cash-owed", "other"], ["cash-owed", "constructor"], ["cash-owed", "__proto__"], ["nothing", "list"]]) assert.equal(await open(key, view), null, `${key}/${view}`);
  assert.equal(await open("cash-owed", "list", "staff"), null, "about the shop's money");
  assert.equal((await fileFor(actor(), "cash-owed", "list", { name: "a.csv", text: "x" }, null, modules, stores))?.title, "list:a.csv");
  await assert.rejects(fileFor(actor("manager"), "cash-owed", "list", { name: "a.csv", text: "x" }, null, modules, stores), (error: any) => error instanceof AuthError && error.status === 403);
  assert.equal(await fileFor(actor(), "weight-charges", "list", { name: "a.csv", text: "x" }, null, modules, stores), null, "off");
  assert.deepEqual((await listFor(actor(), "shiprocket", modules, stores)).filter(agent => agent.key.startsWith("cash") || agent.key.startsWith("weight")),
    [{ key: "cash-owed", number: 13, name: "Cash on delivery owed", on: true, count: "3 late" }, { key: "weight-charges", number: 14, name: "Weight charges", on: false, count: null }]);
  const page = await pageFor(actor(), "cash-owed", modules, stores);
  assert.deepEqual([page?.on, page?.count, page?.settings, page?.canChange], [true, "3 late", { lateDays: 9 }, true]);
  assert.equal(await pageFor(actor(), "can-go-today", modules, stores), null, "its connection is not there");
});

const order = { business_id: business, provider: "shopify", provider_account_id: shop, external_order_id: "gid://shopify/Order/5550001029", order_name: "#1029", total: "1498.00", outstanding: "1498.00", currency: "INR", payment_methods: ["Cash on Delivery (COD)"] };
const parcel = (over: object = {}) => ({ business_id: business, provider: "shiprocket", parcel_ref: "p1", waybill: "1", courier: "Delhivery", order_ref: "#1029", cash_on_delivery: true, collect: "1498.00", state: "delivered", state_words: null, state_at: "2026-12-21T08:00:00Z",
  booked_at: "2026-12-19T05:00:00Z", picked_up_at: "2026-12-20T05:00:00Z", delivered_at: "2026-12-21T08:00:00Z", return_started_at: null, returned_at: null, last_scan_at: null, tries: 1, failure_reason: null, risk: null, charged_grams: null, entered_grams: null,
  freight: null, cash_fee: null, return_freight: null, payout_state: "due", payout_at: null, payout_reference: null, payout_amount: null, source: "read", observed_at: "2026-12-21T09:00:00Z", ...over });
const context = (connected: [string, string][] = [["shopify", shop], ["shiprocket", "shiprocket-1"]]) => ({ actor: actor(), db: undefined as any, entity, entities: [entity], now: new Date("2027-01-01T06:00:00Z"), settings: {}, connected: new Map(connected) as any, on: new Set<string>(), needs: async () => [] });

test("a parcel is joined to its order however the courier wrote the number, and never to another business", async () => {
  const { salesDatabase } = await import("../lib/server/sales-database");
  start(business, ["shopify", "shiprocket"], {}, { channel_orders: [order, { ...order, business_id: otherBusiness, order_name: "#7" }],
    courier_parcels: [parcel(), parcel({ parcel_ref: "p2", order_ref: "1029", observed_at: "2026-12-22T09:00:00Z" }), parcel({ parcel_ref: "p3", order_ref: "5550001029" }), parcel({ parcel_ref: "p4", order_ref: "#9999" }), parcel({ parcel_ref: "x", business_id: otherBusiness })] });
  const ctx = { ...context(), db: salesDatabase() };
  assert.deepEqual(orderRefs({ id: "5550001029", name: "#1029" }), ["#1029", "1029", "5550001029"]);
  const found = await parcelsOfOrders(ctx, [{ id: "5550001029", name: "#1029" }]);
  assert.deepEqual(found.get("5550001029")!.map(one => one.parcel_ref).sort(), ["p1", "p2", "p3"]);
  assert.equal(typeof found.get("5550001029")![0].collect, "number");
  const orders = await ordersOfParcels(ctx, [{ order_ref: "#1029" }, { order_ref: "1029" }, { order_ref: "5550001029" }, { order_ref: "#9999" }, { order_ref: null }]);
  assert.deepEqual([...orders.keys()].sort(), ["#1029", "1029", "5550001029"], "a parcel of an order Threadflo has not read is not guessed at");
  assert.deepEqual(orders.get("1029"), { id: "5550001029", name: "#1029", total: 1498, currency: "INR", cashOnDelivery: true });
  assert.ok(fake.calls.every(call => call.path.includes(`business_id=eq.${business}`)), "every look-up names the business");
  fake.broken.add("courier_parcels");
  await assert.rejects(parcelsOfOrders(ctx, [{ id: "5550001029", name: "#1029" }]));
});

test("1 · orders that need you: one row on Sales, and where an order is", async () => {
  start(business, ["shopify", "shiprocket", "razorpay"], { "orders-need-you": { on: true }, "failed-deliveries": { on: true }, "came-back": { on: true }, "parcels-not-moving": { on: true }, "cash-owed": { on: false } },
    { channel_orders: [order], courier_parcels: [parcel()], gateway_lines: [{ business_id: business, line_ref: "pay_1", kind: "payment", payment_ref: null, order_ref: "1029", amount: "1498.00", fee: "30.00", tax: "5.40", method: "upi", state: "captured",
      happened_at: "2026-12-18T09:00:00Z", settlement_ref: "setl_1", settled_at: "2026-12-20T05:00:00Z", bank_reference: "UTR1", answer_by: null, reason: null, observed_at: "2026-12-21T09:00:00Z" }] });
  let gathered = 0;
  const need = (id: string, what: [string, string], rank: number) => ({ order: id, title: "#" + id, text: what[0], what, rank, href: "/sales/orders/online/order?id=" + id });
  const modules: Record<string, Mod> = { ...MODULES,
    "failed-deliveries": { needs: async () => { gathered += 1; return [need("1038", ["failed delivery", "failed deliveries"], 10), need("1037", ["failed delivery", "failed deliveries"], 10)]; } },
    "came-back": { needs: async () => [need("1031", ["parcel came back", "parcels came back"], 12)] },
    "parcels-not-moving": { needs: async () => { throw Error("down"); } },
    "cash-owed": { needs: async () => [need("1029", ["late payout", "late payouts"], 13)] } };
  assert.deepEqual(await linesFor(actor(), "sales_orders", entity, new URLSearchParams(), modules, stores),
    [{ kind: "row", title: "3 online orders need you", detail: "2 failed deliveries · 1 parcel came back", href: "/more/integrations/tells/view?agent=orders-need-you&view=list", agent: "orders-need-you" }], "the one that is off and the one that failed add nothing");
  const list = await viewFor(actor(), "orders-need-you", "list", new URLSearchParams(), entity, modules, stores);
  assert.deepEqual([list?.sections[0].heading, list?.sections[0].rows?.map(one => one.title)], ["3 need you", ["#1038", "#1037", "#1031"]]);
  assert.equal((await listFor(actor(), "shopify", modules, stores)).find(agent => agent.key === "orders-need-you")?.count, "3 need you");
  assert.ok(gathered >= 1);
  const [where] = await linesFor(actor(), "online_order", entity, new URLSearchParams({ id: "5550001029" }), modules, stores);
  assert.equal(where.kind, "values");
  if (where.kind === "values") {
    assert.equal(where.heading, "Where it is");
    assert.deepEqual(where.values.map(([label]) => label), ["Sent", "Delivered", "Cash on delivery", "Paid online"]);
    assert.match(where.values[2][1], /^₹1,498 not paid out · \d+ days$/);
    assert.match(where.values[3][1], /^Sent to your bank 20 Dec/);
  }
  assert.deepEqual(await linesFor(actor(), "online_order", entity, new URLSearchParams({ id: "77" }), modules, stores), [], "an order Threadflo has not read");
  assert.deepEqual(await linesFor(actor(), "online_order", entity, new URLSearchParams({ id: "not-a-number" }), modules, stores), []);
  assert.ok(noTokensRead(fake));
  assert.doesNotMatch(JSON.stringify([list, where]), /customer_name|phone|@/);
});
