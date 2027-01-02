/**
 * The Shiprocket reader and the agents that read its store, in one run: the made-up Shiprocket is read by the real reader, and the
 * real agents tell of what it stored. The two were built apart; this holds what each expects of the other. Made-up data; no network.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { actor, business, entity, stores, userId } from "./connection-agents/fake-db.mts";
import { account, database, email, order as listed, private_, shiprocket, type Row } from "./connection-agents/shiprocket-fixture.mts";

const { seal } = await import("../lib/integrations/providers/store");
const { readForAgents } = await import("../lib/server/connection-agents/readers/shiprocket");
const { linesFor, viewFor } = await import("../lib/server/connection-agents/index");
const { MODULES } = await import("../lib/server/connection-agents/modules");

const DAY = 86_400_000, shop = "example-caps.myshopify.com", started = Date.now(), ago = (days: number) => new Date(started - days * DAY);
/** As Shiprocket writes a time: India's, with no offset. */
const wrote = (at: Date) => new Date(at.getTime() + 330 * 60_000).toISOString().slice(0, 19).replace("T", " ");
const EMPTY = { waybill: null, courier: null, order_ref: null, cash_on_delivery: null, collect: null, state_words: null, state_at: null, booked_at: null, picked_up_at: null, delivered_at: null, return_started_at: null, returned_at: null, last_scan_at: null, tries: null, failure_reason: null, risk: null,
  charged_grams: null, entered_grams: null, freight: null, cash_fee: null, return_freight: null, payout_state: null, payout_at: null, payout_reference: null, payout_amount: null };
const online = (n: number, over: Row = {}): Row => ({ business_id: business, provider: "shopify", provider_account_id: shop, external_order_id: "gid://shopify/Order/555000" + n, order_name: "#" + n, placed_at: ago(3).toISOString(), cancelled_at: null, gone_at: null, is_test: false, financial_status: "PENDING", fulfilment_status: "UNFULFILLED",
  currency: "INR", total: "1498.00", outstanding: "1498.00", payment_methods: ["Cash on Delivery (COD)"], lines: [{ id: "l1", title: "Trail Cap", option: "Olive", sku: null, variant: "v1", quantity: 1, toSend: 1, total: "1498.00" }], lines_complete: true, ...over });
function start(on: string[], orders: Row[] = []) {
  process.env.THREADFLO_CONNECTION_AGENTS = business;
  database.reset(Object.fromEntries(on.map(key => [key, { on: true }]))); shiprocket.reset();
  const row = (provider: string, account_id: string): Row => ({ business_id: business, provider, connected_by: userId, account_id, account_name: email, access_ciphertext: seal("token-made-up-1"), refresh_ciphertext: null, access_expires_at: new Date(Date.now() + 100 * 3_600_000).toISOString(), refresh_expires_at: null,
    granted_scope: ["unscoped_token"], last_read_at: ago(40).toISOString(), last_read_summary: null, last_error: null, created_at: ago(60).toISOString(), updated_at: ago(40).toISOString() });
  Object.assign(database.tables, { provider_connections: [row("shopify", shop), row("shiprocket", account)], channel_orders: orders, courier_wallets: [], online_order_sales: [], sales_visit_lines: [] });
}
/** One whole read at a time, and then the rows as Postgres holds them: its own column names, and when each was last saved. */
async function read(at: Date) {
  const before = database.saved.length;
  await readForAgents(business, { http: shiprocket.http, now: () => at });
  const saved = new Set(database.saved.slice(before).map(one => one.ref));
  database.tables.courier_parcels = database.tables.courier_parcels.map(row => ({ ...EMPTY, ...Object.fromEntries(Object.entries(row).map(([key, value]) => [key.replace(/[A-Z]/g, letter => "_" + letter.toLowerCase()), value])), source: "read", ...(saved.has(row.parcel_ref) && { observed_at: at.toISOString() }) }));
  database.tables.courier_wallets = database.wallets.slice(-1).map(one => ({ business_id: one.p_business, provider: one.p_provider, provider_account_id: one.p_account, balance: one.p_balance, observed_at: one.p_observed_at }));
}
const ask = (slot: "online_orders" | "online_order", params: Record<string, string>) => linesFor(actor(), slot, entity, new URLSearchParams(params), MODULES, stores) as Promise<any[]>;
const clean = (said: unknown) => { for (const secret of private_) assert.ok(!JSON.stringify(said).includes(secret), secret); };

test("a parcel that simply stopped moving is told of, though only its first read saved it", async () => {
  start(["parcels-not-moving"]); shiprocket.orders = [listed(10035, { updated_at: wrote(ago(6)) })];
  await read(ago(6)); assert.deepEqual(await ask("online_orders", { view: "done" }), []);
  shiprocket.orders = []; await read(ago(0));
  const [group] = await ask("online_orders", { view: "done" });
  assert.equal(group.heading, "1 not moving"); assert.match(group.rows[0].detail, /^No news since .+ · 6 days$/); clean(group);
  // Signed out since: the last whole read was five days ago, so only one day is known of.
  start(["parcels-not-moving"]); shiprocket.orders = [listed(10035, { updated_at: wrote(ago(6)) })];
  await read(ago(5)); shiprocket.status = { "/": 500 }; await assert.rejects(read(ago(0)));
  assert.deepEqual(await ask("online_orders", { view: "done" }), []);
});

test("payouts: due only when Shiprocket says so, and the sums are the amounts to collect", async () => {
  start(["cash-owed"]);
  const cash = (id: number, over: Row) => { const one = listed(id, { status: "DELIVERED", status_code: 7, updated_at: wrote(ago(12)), shipments: [{ id: id + 50_000, awb: "AWB" + id, weight: "0.5", delivered_date: wrote(ago(12)) }] }); shiprocket.single[id] = { ...one, shipments: one.shipments[0], ...over }; return one; };
  shiprocket.orders = [cash(10021, { remittance_status: "Pending" }), cash(10022, { remittance_status: "", remittance_utr: "" }), cash(10023, { remittance_status: "Remitted", remittance_date: wrote(ago(4)), remittance_utr: "UTRMADEUP4471" }), cash(10024, { remittance_status: "Not applicable" })];
  await read(ago(0));
  assert.ok(database.tables.courier_parcels.every(row => row.payout_amount === null), "Shiprocket gives no payout amount");
  const page = (await viewFor(actor(), "cash-owed", "list", new URLSearchParams(), entity, MODULES, stores))!;
  assert.deepEqual(page.sections.map(one => [one.heading, one.rows!.map(row => [row.title, row.value])]), [["1 late", [["#1021", "₹1,498"]]], ["2 not known", [["#1022", "₹1,498"], ["#1024", "₹1,498"]]], ["Paid out", [[page.sections[2].rows![0].title, "₹1,498.00"]]]]);
  clean(page);
});

test("the wallet is stored under the account the agents look for", async () => {
  start(["wallet-low"]);
  shiprocket.orders = [1, 1, 2, 2, 3].map((day, i) => listed(10100 + i, { updated_at: wrote(ago(day)), shipments: [{ id: 60_100 + i, awb: "AWB" + (10100 + i), weight: "0.5", awb_assign_date: wrote(ago(day)) }], awb_data: { charges: { freight_charges: "550" } } }));
  await read(ago(0));
  assert.equal(database.wallets[0].p_account, account);
  assert.deepEqual((await ask("online_orders", { view: "to_send" })).map(one => one.title), ["Shiprocket wallet: ₹212"]);
});

test("a risky order is told of before it is booked and once it is, and not when it has gone", async () => {
  for (const [code, state, n] of [[1, "unknown", 1], [3, "booked", 1], [20, "moving", 0]] as const) {
    start(["risky-orders"], [online(1043)]); shiprocket.orders = [listed(10043, { status: "MADE UP", status_code: code, ...(code === 1 && { shipments: [{ id: 3, awb: "", weight: 0 }] }) })];
    await read(ago(0)); assert.equal(database.tables.courier_parcels[0].state, state);
    const lines = await ask("online_order", { id: "5550001043" });
    assert.deepEqual(lines.map(one => one.title), n ? ["Shiprocket marks this order high risk"] : [], state); clean(lines);
  }
  start(["risky-orders"], [online(1043, { outstanding: "0", payment_methods: ["UPI"] })]); shiprocket.orders = [listed(10043, { status_code: 1 })];
  await read(ago(0)); assert.deepEqual(await ask("online_order", { id: "5550001043" }), [], "paid already");
});

test("an order sent in two parcels: both are told of under the order's own name, and neither says what one piece weighs", async () => {
  start(["parcels-not-moving", "weight-charges"], [online(1070, { fulfilment_status: "FULFILLED" })]);
  shiprocket.orders = [listed(10070, { updated_at: wrote(ago(5)), shipments: [{ id: 9, awb: "AWBSECOND", weight: 1 }, { id: 8, awb: "AWBFIRST", weight: 2 }] })];
  shiprocket.weights = [{ awb_code: "AWBSECOND", order_id: 10070, channel_order_id: "#1070", applied_weight: 1, charged_weight: 2, total_applied_amount: 70, total_charged_amount: 140, weight_discrepancy_date: wrote(ago(1)) }];
  await read(ago(0));
  assert.deepEqual(database.tables.courier_parcels.map(row => row.parcel_ref), ["10070", "10070/9"]);
  const [group] = await ask("online_orders", { view: "done" });
  assert.deepEqual(group.rows.map((row: any) => [row.title, row.href]), Array(2).fill(["#1070", "/sales/orders/online/order?id=5550001070"]));
  database.tables.courier_weight_differences = database.weights[0].p_rows.map((one: Row) => ({ business_id: business, provider: "shiprocket", provider_account_id: account, parcel_ref: one.ref, waybill: one.waybill, order_ref: one.orderRef, charged_grams: one.chargedGrams, entered_grams: one.enteredGrams, extra: one.extra, raised_at: one.raisedAt, state: null, observed_at: new Date().toISOString() }));
  const page = (await viewFor(actor(), "weight-charges", "list", new URLSearchParams(), entity, MODULES, stores))!;
  assert.deepEqual([page.sections[0].rows![0].title, page.sections[0].rows![0].detail], ["#1070 · Trail Cap · Olive", "Charged 2 kg · you entered 1 kg"]);
});
