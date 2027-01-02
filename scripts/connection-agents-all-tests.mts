/**
 * All the parts at once: the one timer for the four readers, who starts which, the real Delhivery reader with the agents that
 * read its store, what a fee holds, an online order's bill, and "Orders that need you" with all seven agents feeding it.
 * Each part was built apart; this holds what each expects of the others. Made-up data; no network.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { mock, test } from "node:test";
import { actor, business, entity, group, installFakeDatabase, noTokensRead, otherBusiness, otherEntity, stores, userId, uuid } from "./connection-agents/fake-db.mts";

Object.assign(process.env, { PROVIDER_TOKEN_ENCRYPTION_KEY: "a made-up passphrase for tests", RAZORPAY_OAUTH_CLIENT_ID: "made-up-client", RAZORPAY_OAUTH_CLIENT_SECRET: "made-up-secret", RAZORPAY_OAUTH_REDIRECT_URI: "https://app.example.test/callback" });
const fake = installFakeDatabase(), readsOnly = globalThis.fetch;
/** What a provider was asked. The made-up database keeps its own list. */
let asked: string[] = [], answer: (url: URL) => unknown = () => ({});
globalThis.fetch = (async (input: any, init: any = {}) => {
  const url = new URL(String(input.url ?? input));
  if (url.host === "127.0.0.1:59997") {
    if (init.method !== "PATCH") return readsOnly(input, init);
    assert.ok(url.pathname.endsWith("/provider_connections"));
    const match = (row: any) => [...url.searchParams].every(([key, value]) => !value.startsWith("eq.") || String(row[key]) === value.slice(3));
    for (const row of fake.tables.provider_connections.filter(match)) Object.assign(row, JSON.parse(init.body));
    return new Response(null, { status: 204 });
  }
  assert.equal(init.method, "GET", "nothing is ever sent to a provider: " + url.href);
  asked.push(url.host + url.pathname);
  return Response.json(answer(url));
}) as typeof fetch;

const { seal } = await import("../lib/integrations/providers/store");
const { AGENTS, urgency } = await import("../lib/connection-agents/registry");
const { readersOf } = await import("../lib/connection-agents/released-on");
const { namedBusinesses } = await import("../lib/connection-agents/release");
const { readAllDue, advertsHour, BEGIN_MS, STOP_MS } = await import("../lib/server/connection-agents/readers/timer");
const { readDelhiveryParcels, readDelhiveryDue } = await import("../lib/server/connection-agents/readers/delhivery");
const { readRazorpayPayments, readRazorpayDue } = await import("../lib/server/connection-agents/readers/razorpay");
const { shiprocketAgentOn } = await import("../lib/server/connection-agents/readers/shiprocket");
const { BOOKS_CALLS_A_DAY, BOOKS_CALLS_A_RUN, TIMER_SECONDS_BETWEEN, readBooksDue } = await import("../lib/server/connection-agents/books-reader");
const { linesFor, listFor, viewFor } = await import("../lib/server/connection-agents/index");
const { oneGroupEach } = await import("../lib/connection-agents/once");
const { MODULES } = await import("../lib/server/connection-agents/modules");
const { feesOf } = await import("../lib/server/connection-agents/gateway");
const { sentRow } = await import("../lib/server/connection-agents/agents/online-payments");
const { courierPayouts, explain, settlements } = await import("../lib/server/connection-agents/agents/bank-lines");
const { costs } = await import("../lib/server/connection-agents/agents/sending-costs");
const { paymentFees } = await import("../lib/server/connection-agents/courier-lines");
const { salesDatabase } = await import("../lib/server/sales-database");
const timer = await import("../app/api/integrations/couriers/timer/route");

const NOW = new Date("2027-01-01T06:00:00Z"), DAY = 86_400_000, ORG = "60000000001", shop = "example-caps.myshopify.com", client = "EXAMPLE CAPS SURFACE", acc = "acc_Made1Up", sr = "1234567";
// The screens ask with the real clock. It is held still, so these pass on any day.
mock.timers.enable({ apis: ["Date"], now: NOW });
const ago = (days: number) => new Date(NOW.getTime() - days * DAY).toISOString();
const ACCOUNTS: Record<string, string> = { shopify: shop, shiprocket: sr, delhivery: client, razorpay: acc };
const connection = (provider: string, over: object = {}) => ({ business_id: business, provider, connected_by: userId, account_id: ACCOUNTS[provider], account_name: null, access_ciphertext: seal("made.up.token"), refresh_ciphertext: null, access_expires_at: null, refresh_expires_at: null, granted_scope: [],
  last_read_at: ago(1), last_read_summary: null, last_error: null, created_at: ago(60), updated_at: ago(1), ...over });
const PARCEL = { courier: null, order_ref: null, cash_on_delivery: null, collect: null, state_words: null, state_at: null, booked_at: null, picked_up_at: null, delivered_at: null, return_started_at: null, returned_at: null, last_scan_at: null, tries: null, failure_reason: null, risk: null,
  charged_grams: null, entered_grams: null, freight: null, cash_fee: null, return_freight: null, payout_state: null, payout_at: null, payout_reference: null, payout_amount: null, source: "read", observed_at: ago(0) };
const parcel = (provider: string, ref: string, state: string, over: object = {}) => ({ ...PARCEL, business_id: business, provider, provider_account_id: ACCOUNTS[provider], parcel_ref: ref, waybill: ref, state, state_at: ago(1), ...over });
const order = (n: number, over: object = {}) => ({ business_id: business, provider: "shopify", provider_account_id: shop, external_order_id: "gid://shopify/Order/555000" + n, order_name: "#" + n, placed_at: ago(9), cancelled_at: null, gone_at: null, is_test: false, financial_status: "PAID", fulfilment_status: "FULFILLED", currency: "INR", total: "1498.00", outstanding: "0.00",
  payment_methods: ["UPI"], lines: [{ id: "l1", title: "Trail Cap", option: "Olive", sku: null, variant: "v1", quantity: 1, toSend: 0, total: "1498.00" }], lines_complete: true, tracking: [], ...over });
const paid = (ref: string, over: object = {}) => ({ business_id: business, line_ref: ref, kind: "payment", payment_ref: null, order_ref: null, amount: "1498.00", fee: null, tax: null, method: "upi", state: "captured", happened_at: ago(5), settlement_ref: null, settled_at: null, bank_reference: null, answer_by: null, reason: null, observed_at: ago(0), ...over });
const tie = (n: number, visit: string) => ({ business_id: business, provider: "shopify", provider_account_id: shop, external_order_id: "gid://shopify/Order/555000" + n, order_name: "#" + n, visit_id: visit, recorded_at: ago(3) });
const snake = (key: string) => ({ ref: key === "ref" ? "parcel_ref" : "" }[key] || key.replace(/[A-Z]/g, letter => "_" + letter.toLowerCase()));

function start(on: string[], connected = ["shopify", "shiprocket", "delhivery", "razorpay", "zoho"], tables: Record<string, any[]> = {}, released = business) {
  process.env.THREADFLO_CONNECTION_AGENTS = released; asked = []; answer = () => ({});
  fake.reset({ provider_connections: connected.filter(one => one !== "zoho").map(one => connection(one)), accounting_connections: connected.includes("zoho") ? [{ id: uuid(50), business_id: business, provider: "zoho_books", status: "connected", provider_organization_id: ORG, api_domain: "https://www.zohoapis.in" }] : [],
    meta_ads_connections: [], business_groups: [{ id: group, auth_business_id: business, is_demo: false }], accounting_financial_cache: [], accounting_entity_links: [], channel_orders: [], courier_parcels: [], gateway_lines: [], online_order_sales: [], sales_visits: [], sales_visit_lines: [], sale_entries: [], ...tables });
  fake.rpc.connection_agent_switches_of = body => body.p_business === business ? Object.fromEntries(on.map(key => [key, { on: true }])) : {};
  // The store's own rules are tested on a real Postgres. Here: the newest word wins, and nothing known is lost.
  fake.rpc.record_courier_parcels = body => {
    for (const one of body.p_parcels) {
      const held = fake.tables.courier_parcels.find(row => row.parcel_ref === one.ref && row.provider === body.p_provider), row: any = held ?? parcel(body.p_provider, one.ref, "unknown");
      if (!held) fake.tables.courier_parcels.push(row);
      for (const [key, value] of Object.entries(one)) if (key !== "ref" && value !== undefined) row[snake(key)] = value;
      row.observed_at = body.p_observed_at;
    }
    return body.p_parcels.length;
  };
  fake.rpc.record_gateway_lines = body => body.p_lines.length;
}
const ask = (slot: any, params: Record<string, string> = {}, role = "owner") => linesFor(actor(role), slot, entity, new URLSearchParams(params), MODULES, stores) as Promise<any[]>;
const open = (key: string, view: string, params: Record<string, string> = {}) => viewFor(actor(), key, view, new URLSearchParams(params), entity, MODULES, stores);

// ---- Delhivery, read by the real reader, told by 10, 11 and 12 ----
const person = { Name: "Madeup Receiver", Telephone1: ["9000012345"], Address1: ["Flat 7 Invented Lane"], City: "Pune", PinCode: 411099 };
const india = (iso: string) => new Date(Date.parse(iso) + 330 * 60_000).toISOString().slice(0, 19);
const shipment = (AWB: string, status: object, over: object = {}) => ({ Shipment: { AWB, Client: client, ReferenceNo: "9000012345", OrderType: "COD", CODAmount: 749, DispatchCount: 0, PickUpDate: india(ago(8)), Consignee: person, ...over, Status: { Status: "In Transit", StatusType: "UD", StatusDateTime: india(ago(6)), StatusLocation: "Pune_Hub (Maharashtra)", Instructions: "", ...status } } });
const bill = (n: number) => String(12345678000000 + n);
const at = (day: number) => new Date(NOW.getTime() - day * DAY);

test("10, 11 and 12 speak of Delhivery's parcels as its own reader stored them, in days up to its last whole reading", async () => {
  const ON = ["failed-deliveries", "parcels-not-moving", "came-back"], waybills = [1, 2, 3, 4].map(n => ({ number: bill(n), company: "Delhivery", at: ago(8) }));
  const answers: Record<string, any> = { [bill(1)]: shipment(bill(1), { Status: "Pending", StatusDateTime: india(ago(1)), Instructions: "Customer not available. Called 90000 12345, Madeup" }, { DispatchCount: 2 }), [bill(2)]: shipment(bill(2), {}),
    [bill(3)]: shipment(bill(3), { Status: "RTO", StatusType: "DL", StatusDateTime: india(ago(1)) }, { ReturnedDate: india(ago(1)) }), [bill(4)]: shipment(bill(4), { Status: "In Transit", StatusDateTime: india(ago(1)) }) };
  const delhivery = (url: URL) => ({ ShipmentData: url.searchParams.get("waybill")!.split(",").flatMap(one => answers[one] ?? []) });
  start(ON, ["shopify", "delhivery"], { channel_orders: waybills.map((one, i) => order(1041 + i, { tracking: [one] })) });
  answer = delhivery;
  assert.deepEqual(await readDelhiveryParcels(business, { now: at(0) }), { asked: 4, found: 4, complete: true });
  const row = fake.tables.provider_connections.find(one => one.provider === "delhivery")!;
  assert.deepEqual([row.last_read_at, row.last_read_summary], [NOW.toISOString(), { parcels: { upTo: NOW.toISOString() } }], "both, as the Shiprocket reader sets them");
  const groups = (await ask("online_orders", { view: "done" })).map(one => [one.heading, one.rows.map((each: any) => [each.title, each.detail])]);
  assert.deepEqual(groups, [["1 could not be delivered", [["#1041", "Customer not available. Called · 2nd try"]]], ["1 not moving", [["#1042", "No news since 26 Dec 2026 · 6 days"]]], ["1 came back", [["#1043", "Reached you 31 Dec 2026, says the courier"]]]]);
  const said = JSON.stringify([groups, await ask("online_order", { id: "5550001041" }), fake.tables.courier_parcels]);
  assert.doesNotMatch(said, /Madeup|Invented|90000|411099|Shiprocket/);
  assert.match(JSON.stringify(await ask("online_order", { id: "5550001041" })), /one\.delhivery\.com/);

  // Only the first reading, five days ago, got through its list. Today's was refused: the days stop there, and nothing turns "stuck".
  for (const [fails, days] of [[false, 6], [true, 0]] as const) {
    start(ON, ["shopify", "delhivery"], { channel_orders: [order(1042, { tracking: [waybills[1]] })] }); answer = delhivery;
    await readDelhiveryParcels(business, { now: at(5) });
    if (fails) await assert.rejects(readDelhiveryParcels(business, { now: at(0), http: (async () => new Response("{}", { status: 500 })) as typeof fetch })); else await readDelhiveryParcels(business, { now: at(0) });
    const held = fake.tables.provider_connections.find(one => one.provider === "delhivery")!;
    assert.equal(held.last_read_summary.parcels.upTo, at(fails ? 5 : 0).toISOString()); assert.equal(held.last_read_at, held.last_read_summary.parcels.upTo);
    assert.deepEqual((await ask("online_orders", { view: "done" })).map(one => one.rows[0].detail), days ? [`No news since 26 Dec 2026 · ${days} days`] : []);
  }
  // A person's plain check while nothing was on asks about one waybill. It is not a reading of the parcels.
  start(ON, ["shopify", "delhivery"], { channel_orders: [order(1042)], courier_parcels: [parcel("delhivery", bill(2), "moving", { order_ref: "#1042", last_scan_at: ago(6), observed_at: ago(6) })] });
  Object.assign(fake.tables.provider_connections.find(one => one.provider === "delhivery")!, { last_read_at: ago(0), last_read_summary: { waybill: bill(9) } });
  assert.deepEqual(await ask("online_orders", { view: "done" }), []);
});

// ---- One timer ----
const route = () => timer.GET(new Request("https://app.threadflo.in/api/integrations/couriers/timer", { headers: { authorization: "Bearer a-made-up-secret" } }));
test("the timer: blank asks nothing, and each reader goes only where something that needs it is on", async () => {
  process.env.CRON_SECRET = "a-made-up-secret";
  for (const off of ["", "  ", "everyone", "*", ":cash-owed"]) { start(["follow-parcels"], undefined, {}, off); const said = await route(); assert.deepEqual([said.status, await said.json(), fake.calls.length, asked.length], [200, {}, 0, 0], `"${off}"`); }
  assert.deepEqual(namedBusinesses(`${business}:cash-owed, ${otherBusiness},${business},x`), [business, otherBusiness]);
  // Released, and nothing switched on: no provider is asked.
  start([]); assert.deepEqual(await (await route()).json(), Object.fromEntries(["shiprocket", "delhivery", "razorpay", "zoho_books", "meta_ads"].map(one => [one, { read: 0, failed: 0, left: 0 }]))); assert.equal(asked.length, 0);
  // Released for one connection's agents only: the other three are not even looked up.
  start(["follow-parcels"], undefined, {}, `${business}:follow-parcels`); answer = () => ({ ShipmentData: [] });
  await readAllDue(); assert.ok(fake.calls.every(call => !/provider=eq\.(shiprocket|razorpay)/.test(call.path) && !/begin_books/.test(call.path)));
  start(["check-payment"]); answer = () => ({ items: [] });
  const done = await readAllDue(); assert.deepEqual([done.razorpay, done.delhivery, done.shiprocket, done.zoho_books], [{ read: 1, failed: 0, left: 0 }, ...Array(3).fill({ read: 0, failed: 0, left: 0 })]);
  assert.ok(asked.length > 0 && asked.every(one => one.startsWith("api.razorpay.com/v1/")));
  const { crons } = JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url), "utf8")); assert.deepEqual(crons.map((one: { path: string }) => one.path).filter((path: string) => /courier|delhivery|razorpay|zoho|shiprocket/.test(path)), ["/api/integrations/couriers/timer"], "one timer for all four");
});

test("the timer: just read, refused, and out of time", async () => {
  const gateway = () => fake.tables.provider_connections.find(one => one.provider === "razorpay")!, none = { read: 0, failed: 0, left: 0 }, soon = Date.now() + 60_000;
  start(["check-payment"]); gateway().updated_at = ago(0); assert.deepEqual(await readRazorpayDue(soon), none, "somebody has just read it");
  start(["check-payment"]); gateway().last_error = "Razorpay no longer accepts this connection. Connect again."; assert.deepEqual(await readRazorpayDue(soon), none);
  start(["follow-parcels"]); fake.tables.provider_connections.find(one => one.provider === "delhivery")!.last_error = "Delhivery did not accept this token."; assert.deepEqual(await readDelhiveryDue(soon), none);
  assert.equal(asked.length, 0);
  start(["check-payment"]); assert.deepEqual(await readRazorpayDue(Date.now()), { ...none, left: 1 }); assert.equal(asked.length, 0);
  // Half way, the time of a run is up: what was read is kept, and the date of the last whole reading stays.
  start(["check-payment"]); answer = () => ({ items: [] });
  assert.deepEqual(await readRazorpayPayments(business, { now: NOW, until: Date.now() }), { ran: true, complete: false, calls: 0, stored: 0 }); assert.equal(gateway().last_read_at, ago(1));
});

test("the timer asks Meta only between 6 and 7 in the morning, India time", () => {
  // 00:38 and 01:08 UTC are the two turns at 6:08 and 6:38 in India. The turns before and after are not.
  assert.deepEqual(["2027-01-05T00:08:00Z", "2027-01-05T00:38:00Z", "2027-01-05T01:08:00Z", "2027-01-05T01:38:00Z", "2027-01-05T12:38:00Z"].map(at => advertsHour(new Date(at))), [false, true, true, false, false]);
});

test("the timer: a provider that hangs or breaks holds up no other, and the answer comes within the time a call may take", async () => {
  process.env.THREADFLO_CONNECTION_AGENTS = business;
  const good = { read: 1, failed: 0, left: 0 }, told: number[] = [], readers = { slow: () => new Promise<never>(() => {}), broken: async () => { throw Error("down"); }, good: async (until: number) => { told.push(until - Date.now()); return good; } };
  assert.deepEqual(await readAllDue({ readers, stop: 30 }), { slow: "stopped", broken: "failed", good });
  assert.deepEqual(told, [BEGIN_MS]);
  assert.ok(BEGIN_MS + 60_000 + 20_000 < STOP_MS && STOP_MS < timer.maxDuration * 1000, "the last run begun, its own minute and its last question still fit");
});

test("the timer leaves Zoho Books within 20 calls a run and 200 a day, with some left for a person", async () => {
  assert.deepEqual([BOOKS_CALLS_A_RUN, BOOKS_CALLS_A_DAY], [20, 200]);
  assert.ok(Math.ceil(DAY / 1000 / TIMER_SECONDS_BETWEEN) * BOOKS_CALLS_A_RUN < BOOKS_CALLS_A_DAY);
  for (const on of [[], ["check-payment"]]) { start(on); assert.deepEqual(await readBooksDue(Date.now() + 1000), { read: 0, failed: 0, left: 0 }); }
  start(["bank-lines"]); const gaps: number[] = [], finished: any[] = [];
  fake.rpc.begin_books_reading = body => { gaps.push(body.p_gap); return gaps.length === 1 ? { calls: 190 } : null; };
  fake.rpc.finish_books_reading = body => { finished.push(body); return null; }; fake.rpc.replace_books_bank_lines = () => 0;
  const zoho = { calls: 0, fetch: (async () => { zoho.calls += 1; return Response.json({ code: 0, banktransactions: [], page_context: { has_more_page: true } }); }) as typeof fetch };
  assert.deepEqual(await readBooksDue(Date.now() + 1000, { fetch: zoho.fetch, token: async () => "made-up" }), { read: 1, failed: 0, left: 0 });
  assert.ok(zoho.calls > 0 && zoho.calls <= 10, "only what is left of the day"); assert.equal(finished[0].p_calls, zoho.calls);
  assert.deepEqual(await readBooksDue(Date.now() + 1000), { read: 0, failed: 0, left: 0 }, "read less than three hours ago"); assert.deepEqual(gaps, [TIMER_SECONDS_BETWEEN, TIMER_SECONDS_BETWEEN]);
});

test("a reader is started by every agent that reads its store, and by no other", async () => {
  // From the code itself: an agent that looks at payments is either on the list, or is 1, whose page promises that it reads nothing new.
  const folder = new URL("../lib/server/connection-agents/agents/", import.meta.url), uses = readdirSync(folder).filter(name => /from "\.\.\/gateway(-links)?"|paymentFees/.test(readFileSync(new URL(name, folder), "utf8"))).map(name => name.replace(".ts", "")).sort();
  assert.deepEqual(uses, [...readersOf("razorpay"), "orders-need-you"].sort());
  const runs = async (key: string, connected?: string[]) => { start([key], connected); answer = () => ({ items: [] }); return (await readRazorpayPayments(business, { now: NOW })).ran; };
  for (const { key } of AGENTS) assert.equal(await runs(key), readersOf("razorpay").includes(key), key);
  assert.equal(await runs("sending-costs", ["shiprocket"]), false, "Razorpay is not connected");
  assert.equal(await runs("sending-costs", ["razorpay"]), false, "Shiprocket, where this one lives, is not connected");
  assert.equal(await runs("bank-lines", ["razorpay", "zoho"]), true);
  // 24 explains Shiprocket's payouts as well.
  start(["bank-lines"]); assert.equal(await shiprocketAgentOn(business), true); start(["bank-lines"], ["shiprocket"]); assert.equal(await shiprocketAgentOn(business), false);
  for (const key of ["bank-lines", "sending-costs"]) for (const name of readersOf("razorpay").includes(key) ? ["Razorpay"] : []) assert.match(AGENTS.find(one => one.key === key)!.reads, new RegExp(name), "its page says that it reads it");
  assert.match(AGENTS.find(one => one.key === "bank-lines")!.reads, /Shiprocket/);
});

// ---- What a fee holds ----
test("Razorpay's fee has its GST inside: never added again, never taken off, in 20, 24 and 26 alike", async () => {
  // ₹42,300 taken. The fee is ₹998.28 with ₹152.28 of GST in it, so ₹41,301.72 goes to the bank. Read the other way it would be ₹41,149.44, or fees of ₹846.
  const when = ago(2), two = [["30000.00", "708.00", "108.00"], ["12300.00", "290.28", "44.28"]].map(([amount, fee, tax], i) => paid("pay_" + i, { amount, fee, tax, order_ref: "#10" + i, settlement_ref: "setl_1", settled_at: when, bank_reference: "UTR88108810" }));
  const typed = two.map(one => ({ ...one, amount: Number(one.amount), fee: Number(one.fee), tax: Number(one.tax) })) as any[];
  assert.deepEqual(feesOf(typed), { total: 998.28, unknown: 0 }); assert.deepEqual(feesOf([...typed, { fee: null }]), { total: 998.28, unknown: 1 }); assert.deepEqual(feesOf([{ fee: .1 }, { fee: .2 }]), { total: .3, unknown: 0 });
  const sending = { ...paid("setl_1"), kind: "settlement", amount: 41301.72, happened_at: when, bank_reference: "UTR88108810" } as any;
  assert.equal(sentRow(sending, typed, [], NOW).detail, "2 orders · ₹42,300.00 less ₹998.28 fees", "and nothing is left over \"for other reasons\"");
  assert.match(sentRow({ ...sending, amount: 41149.44 }, typed, [], NOW).detail!, /₹152\.28 less for other reasons/);
  const [payout] = settlements(typed, [], NOW), line = (amount: number) => [{ id: "1", day: when.slice(0, 10), amount, way: null, words: null, reference: null }];
  assert.deepEqual([payout.amount, payout.fees], [41301.72, 998.28]);
  assert.deepEqual([41301.72, 41149.44, 41454].map(amount => explain(line(amount), [payout], 3).size), [1, 0, 0]);
  start(["sending-costs"], undefined, { gateway_lines: two });
  const ctx: any = { actor: actor(), db: salesDatabase(), connected: new Map([["razorpay", acc]]) }, fees = await paymentFees(ctx, ago(10), ago(0));
  assert.deepEqual(fees, { fees: 998.28, payments: 2, unknown: 0 });
  const shown = (freight: number, cash_fee: number) => { const { rows, total } = costs([{ ...PARCEL, state: "delivered", freight, cash_fee } as any], fees); return [rows.map(one => one.value), total]; };
  assert.deepEqual(shown(100, 0), [["₹100", "₹998"], 1098]);
  assert.deepEqual(shown(100.4, 10.4), [["₹100", "₹10", "₹998"], 1108], "the sum is of what the rows show: whoever adds them up gets the same");
});

test("24 · a payout counts with what was paid out where that is stored, and with the amount to collect where it is not", async () => {
  const paidOut = (provider: string, n: number, collect: number | null, amount: number | null, over: object = {}) => parcel(provider, "p" + n, "delivered", { order_ref: "#20" + n, cash_on_delivery: true, collect, payout_state: "paid", payout_at: ago(4), payout_reference: provider === "delhivery" ? "DLPAY77" : "SRPAY77", payout_amount: amount, ...over });
  // Delhivery's file: ₹749 to collect, ₹700 paid. One parcel whose file line is not there counts with what was to be collected.
  const all = [paidOut("delhivery", 1, 749, 700), paidOut("delhivery", 2, 500, null), paidOut("delhivery", 3, null, 300, { state: "moving" }), paidOut("shiprocket", 4, 999, null)] as any[];
  assert.deepEqual(courierPayouts(all, NOW).map(one => [one.name, one.amount]), [["Delhivery", 1500], ["Shiprocket", 999]]);
  assert.deepEqual(courierPayouts([...all.slice(0, 3), paidOut("delhivery", 5, null, null)] as any[], NOW), [], "one amount nobody knows");
  const bank = (id: string, amount: number) => ({ business_id: business, provider: "zoho_books", organization_id: ORG, remote_type: "books_bank_line", remote_id: id, retrieved_at: ago(0), normalized: { on: ago(4).slice(0, 10), amount, way: null, words: null, reference: null } });
  start(["bank-lines"], undefined, { courier_parcels: [...all, paidOut("delhivery", 9, 40, 40, { provider_account_id: "AN OLDER ACCOUNT" })], accounting_financial_cache: [bank("1", 1500), bank("2", 1549), bank("3", 999)] });
  const rows = (await open("bank-lines", "list"))!.sections[0].rows!.map(one => one.detail);
  assert.deepEqual(rows, ["Delhivery’s payout for 3 orders", "Threadflo cannot explain this one", "Shiprocket’s payout for 1 order"]);
  // More payments than one answer gives: a settlement is added up from all of them or from none.
  fake.broken.add("gateway_lines"); assert.equal((await open("bank-lines", "list"))!.sections[0].rows!.length, 3);
});

// ---- The bill of an online order ----
const visit = uuid(71), sale = uuid(61), question = (over: object = {}) => paid("disp_1", { kind: "dispute", payment_ref: "pay_9", order_ref: "#1019", amount: "3499.00", state: "open", answer_by: "2027-01-06T12:00:00Z", reason: "Goods not received", ...over });
const books = (over: object = {}) => ({ business_id: business, provider: "zoho_books", organization_id: ORG, remote_type: "books_invoice", remote_id: "7", retrieved_at: ago(0), "normalized->>localId": sale, normalized: { localId: sale, tie: "link", number: "INV-204", state: "paid", total: 1498, due: 0, paidOn: "2026-12-28", paidAmount: 1498, ...over } });
const sold = (over: object = {}) => ({ id: visit, business_id: business, company_entity_id: entity, status: "confirmed", sale_id: sale, ...over });
const entry = { id: sale, business_group_id: group, invoice_number: "SI-2056", sale_date: "2026-12-29", customer_name: "Meera Invented" };
const everything = (over: Record<string, any[]> = {}) => ({ channel_orders: [order(1019)], online_order_sales: [tie(1019, visit)], sales_visits: [sold()], sale_entries: [entry], accounting_financial_cache: [books()], gateway_lines: [question()], ...over });

test("1 · \"In the books\" says what Zoho holds for the sale tied to the order, and nothing without a tie, Zoho or its agent", async () => {
  const last = async (on: string[], tables: object = {}, connected?: string[], role = "staff") => { start(["orders-need-you", ...on], connected, everything(tables as any)); const [where] = await ask("online_order", { id: "5550001019" }, role); return Object.fromEntries(where?.values ?? [])["In the books"]; };
  const ON = ["invoices-disagree"];
  assert.equal(await last(ON), "Invoice INV-204, paid 28 Dec 2026"); assert.ok(noTokensRead(fake));
  assert.equal(await last(ON, { accounting_financial_cache: [books({ state: "overdue", due: 1498, paidOn: null })] }), "Invoice INV-204, not paid yet");
  assert.equal(await last([]), undefined, "the one that reads invoices is off"); assert.ok(!fake.calls.some(call => /online_order_sales|accounting_financial_cache/.test(call.path)), "and nothing is looked up");
  assert.equal(await last(["bank-lines"]), undefined, "24 has no invoices read, so what is stored may be old");
  assert.equal(await last(ON, {}, ["shopify"]), undefined, "Zoho Books is not connected");
  for (const [why, tables] of Object.entries({ "no sale was recorded from it": { online_order_sales: [] }, "a sale tied to another order": { online_order_sales: [tie(1018, visit)] }, "Zoho holds no invoice for it": { accounting_financial_cache: [] }, "a store this person may not see": { sales_visits: [sold({ company_entity_id: otherEntity })] } })) assert.equal(await last(ON, tables), undefined, why);
  // Not being able to look must not take the other lines away.
  start(["orders-need-you", ...ON], undefined, everything({ courier_parcels: [parcel("delhivery", "1", "delivered", { order_ref: "#1019", delivered_at: ago(3), picked_up_at: ago(6), cash_on_delivery: true, collect: 749 })] })); fake.broken.add("online_order_sales");
  assert.deepEqual((await ask("online_order", { id: "5550001019" }))[0].values.map(([name]: string[]) => name), ["Sent", "Delivered"], "nor is a payout nobody spoke of called \"not paid out\"");
});

test("21 · the bill's number and date are in the proof when a sale is tied to the order, and the line is left out when not", async () => {
  const proof = async (tables: object = {}) => { start(["questioned-payments"], undefined, everything(tables as any)); const view = (await open("questioned-payments", "one", { ref: "disp_1" }))!; return { facts: Object.fromEntries(view.sections[1].values!), text: (view.actions!.find(one => one.kind === "copy") as any).text as string }; };
  const tied = await proof(); assert.equal(tied.facts.Bill, "SI-2056 · 29 Dec 2026"); assert.match(tied.text, /\nBill: SI-2056 · 29 Dec 2026\n/); assert.doesNotMatch(tied.text, /Meera/);
  for (const tables of [{ online_order_sales: [] }, { sales_visits: [] }, { sale_entries: [] }]) { const { facts, text } = await proof(tables); assert.ok(!("Bill" in facts) && !/Bill/.test(text)); assert.ok(facts["Order placed"]); }
  start(["questioned-payments"], undefined, everything()); fake.broken.add("online_order_sales"); assert.ok(await open("questioned-payments", "one", { ref: "disp_1" }), "the page still opens");
});

// ---- Everything that needs a person ----
test("1 · all seven that feed it at once: each its own number and words, each order counted once", async () => {
  const SEVEN = ["sale-not-recorded", "failed-deliveries", "parcels-not-moving", "came-back", "cash-owed", "questioned-payments", "refunds-not-sent"];
  assert.deepEqual(Object.entries(MODULES).filter(([, one]) => one.needs).map(([key]) => key).sort(), [...SEVEN].sort(), "no other agent feeds it");
  const orders = [1036, 1038, 1035, 1031, 1029, 1019, 1027], tables = { channel_orders: orders.map(n => order(n, n === 1027 ? { financial_status: "REFUNDED" } : {})), online_order_sales: orders.filter(n => n !== 1036).map((n, i) => tie(n, uuid(700 + i))), sales_visit_lines: orders.map((_, i) => ({ id: uuid(800 + i), visit_id: uuid(700 + i), quantity: 1, returned: 0 })),
    courier_parcels: [parcel("delhivery", "1", "failed", { order_ref: "#1038", tries: 2, failure_reason: "Customer not available" }), parcel("shiprocket", "2", "moving", { order_ref: "1035", last_scan_at: ago(5) }), parcel("delhivery", "3", "returned", { order_ref: "#1031", returned_at: ago(4) }),
      parcel("shiprocket", "4", "delivered", { order_ref: "#1029", cash_on_delivery: true, collect: "1498.00", delivered_at: ago(11), payout_state: "due" })],
    gateway_lines: [question(), paid("pay_27", { order_ref: "#1027" }), paid("rfnd_1", { kind: "refund", payment_ref: "pay_27", state: "failed", happened_at: ago(3) })] };
  start(["orders-need-you", ...SEVEN], undefined, tables);
  const list = (await open("orders-need-you", "list"))!;
  assert.equal(list.sections[0].heading, "7 need you");
  assert.deepEqual(list.sections[0].rows!.map(one => [one.title, one.detail]), [["#1038", "Could not be delivered · answer today"], ["#1019", "A bank is questioning it · answer by 6 Jan"], ["#1035", "No news since 27 Dec 2026"], ["#1031", "Came back 28 Dec 2026, says the courier"], ["#1027", "Refund of 29 Dec 2026 failed"], ["#1029", "Cash not paid out · 11 days"], ["#1036", "Sent · no sale recorded"]]);
  assert.ok(list.sections[0].rows!.every(one => one.href));
  const [row] = (await ask("sales_orders")).filter(one => one.agent === "orders-need-you");
  assert.deepEqual([row.title, row.detail], ["7 online orders need you", "1 failed delivery · 1 questioned payment · 5 others"]);
  // Each one's own rank and words, one and many.
  const kinds = new Map<string, any>();
  const spied = Object.fromEntries(Object.entries(MODULES).map(([key, one]) => [key, one.needs ? { ...one, needs: async (ctx: any) => { const found = await one.needs!(ctx); for (const need of found) { assert.equal(need.rank, urgency(key), key); kinds.set(key, need.what); } return found; } } : one]));
  await viewFor(actor(), "orders-need-you", "list", new URLSearchParams(), entity, spied, stores);
  assert.equal(kinds.size, 7); assert.equal(new Set([...kinds.values()].flat()).size, 14, "no two share a word, and one and many differ");
  for (const words of [...kinds.values()].flat()) assert.doesNotMatch(words, /NDR|RTO|COD|dispute|remittance|AWB|agent/i);
  // One order with two troubles is one order, with the more urgent of the two.
  start(["orders-need-you", ...SEVEN], undefined, { ...tables, courier_parcels: [parcel("delhivery", "1", "failed", { order_ref: "#1027" })], online_order_sales: orders.map((n, i) => tie(n, uuid(700 + i))), gateway_lines: tables.gateway_lines.slice(1) });
  assert.equal((await open("orders-need-you", "list"))!.sections[0].heading, "1 needs you");
  assert.deepEqual((await open("orders-need-you", "list"))!.sections[0].rows!.map(one => one.detail), ["Could not be delivered · answer today"]);
  assert.deepEqual([(await ask("sales_orders"))[0].title, (await ask("sales_orders"))[0].detail], ["1 online order needs you", "1 failed delivery"]);
  assert.equal((await listFor(actor(), "shopify", MODULES, stores)).find(one => one.key === "orders-need-you")!.count, "1 needs you");
  // Staff: nothing about the shop's money, in the list or in the count.
  start(["orders-need-you", ...SEVEN], undefined, tables);
  assert.equal((await ask("sales_orders", {}, "staff"))[0].title, "5 online orders need you");
});

test("1 · its search finds what Online orders' own would: the number, an item on the order, or a scanned code", async () => {
  const line = (title: string, option: string, sku: string | null, variant: string) => ({ id: "l1", title, option, sku, variant, quantity: 1, toSend: 0, total: "749.00" }), none = { inventory_units: [], item_colour_code_aliases: [], purchase_item_code_map: [], products: [], channel_variant_mappings: [] };
  const tables = { ...none, channel_orders: [order(1038, { lines: [line("Trail Cap", "Rust", "TC-R", "v1")] }), order(1031, { lines: [line("Peak Cap", "Navy", null, "v2")] })], online_order_sales: [tie(1038, uuid(700)), tie(1031, uuid(701))],
    courier_parcels: [parcel("shiprocket", "1", "failed", { order_ref: "#1038" }), parcel("shiprocket", "2", "returned", { order_ref: "#1031", returned_at: ago(2) }), parcel("shiprocket", "3", "failed", { order_ref: "#77" })] };
  const find = async (q: string, over: Record<string, any[]> = {}) => { start(["orders-need-you", "failed-deliveries", "came-back"], undefined, { ...tables, ...over }); const { sections, bottom } = (await open("orders-need-you", "list", { q }))!; return [sections[0].heading, sections[0].rows!.map(one => one.title), bottom]; };
  assert.deepEqual(await find(""), ["3 need you", ["#1038", "#77", "#1031"], undefined]); assert.ok(!fake.calls.some(call => /inventory_units|products/.test(call.path)), "nothing is looked up until somebody searches");
  for (const [typed, titles] of [["1038", ["#1038"]], ["#10", ["#1038", "#1031"]], [" peak cap navy ", ["#1031"]], ["tc-r", ["#1038"]], ["77", ["#77"]]] as const) assert.deepEqual(await find(typed), [`${titles.length} ${titles.length === 1 ? "needs" : "need"} you`, titles, undefined], typed);
  assert.deepEqual(await find("lehenga"), ["No matching orders", [], undefined]);
  // A Threadflo label stands for an item, and a person matched that item to what the shop sells.
  const held = { inventory_units: [{ company_entity_id: entity, barcode: "UF-9", product_id: uuid(60), purchase: null }], channel_variant_mappings: [{ business_id: business, provider: "shopify", provider_account_id: shop, decision: "confirmed", product_id: uuid(60), external_variant_id: "v2" }] };
  assert.deepEqual((await find("UF-9", held))[1], ["#1031"]); assert.ok(noTokensRead(fake));
});

const ALL = () => AGENTS.map(one => one.key), page = async (n: number, role = "owner") => ask("online_order", { id: "555000" + n }, role);
/** Every labelled value, note and text on one order, as [label, value]. */
const facts = (lines: any[]) => lines.flatMap(one => one.kind === "values" ? one.values : one.kind === "notice" ? [["notice", one.title + ". " + one.text]] : one.kind === "row" ? [[one.title, one.detail]] : []) as [string, string][];
const silent = () => { fake.rpc.channel_custom_orders = () => []; fake.rpc.channel_matches = () => []; fake.rpc.sales_catalogue_stock_summary = () => []; fake.rpc.pieces_with_karigars = () => ({ unsaid: 0, held: [] }); };

test("Online orders, under Sent: the most urgent groups come first, and no sale recorded comes last", async () => {
  start(ALL(), undefined, { inventory_locations: [], company_entities: [], courier_wallets: [], channel_orders: [1036, 1038, 1035, 1031, 1030, 1029].map(n => order(n)), online_order_sales: [tie(1029, uuid(700))], courier_parcels: [parcel("delhivery", "1", "failed", { order_ref: "#1038" }), parcel("shiprocket", "2", "moving", { order_ref: "1035", last_scan_at: ago(5) }),
    parcel("delhivery", "3", "returned", { order_ref: "#1031", returned_at: ago(4) }), parcel("delhivery", "5", "returning", { order_ref: "#1030", return_started_at: ago(1) }), parcel("shiprocket", "4", "delivered", { order_ref: "#1029", cash_on_delivery: true, collect: "1498.00", delivered_at: ago(11), payout_state: "due" })] }); silent();
  const lines = await ask("online_orders", { view: "done", orders: "5550001031,5550001030,5550001036,5550001029" });
  assert.deepEqual(lines.filter(one => one.kind === "group").map(one => one.heading), ["1 could not be delivered", "1 not moving", "1 came back", "On the way back", "Cash on delivery", "1 with no sale recorded"]);
  assert.ok(lines.every(one => one.kind !== "row"), "a row with no heading would stand in another group");
  // The two that did not arrive are not asked for, and say so in the list below.
  // #1035 and #1038 have no sale recorded either. Each is listed once, under what is more urgent, and 3's own list still holds them.
  const rows = lines.filter(one => one.kind === "group").flatMap(one => one.rows.map((row: any) => row.title));
  assert.deepEqual(rows, ["#1038", "#1035", "#1031", "#1030", "1 cash payout is late", "#1036"]); assert.doesNotMatch(JSON.stringify(lines.filter(one => one.kind === "group")), /"(?:order|counted|first|all)":/, "what puts them together stays on the server");
  assert.deepEqual((await open("sale-not-recorded", "list"))!.sections[0].rows!.map(one => one.title).sort(), ["#1035", "#1036", "#1038"]);
  assert.deepEqual(lines.filter(one => one.kind === "flag").map(one => one.text.replace(/^Sent · ordered [^·]+ · /, "")).sort(), ["came back, says the courier", "coming back, says the courier", "no sale recorded", "sale recorded"]);
});

test("3 · no sale is asked for while the courier says the parcel did not reach the buyer", async () => {
  const at = async (parcels: any[], over: object = {}, connected?: string[]) => { start(["sale-not-recorded"], connected, { channel_orders: [order(1031, over)], courier_parcels: parcels }); const lines = await page(1031), list = (await open("sale-not-recorded", "list"))!; return [lines.map(one => one.label ?? one.title + ". " + one.text), list.sections[0].rows!.length] as const; };
  const one = (state: string, over: object = {}) => parcel("shiprocket", "1", state, { order_ref: "#1031", ...over }), no = (words: string) => [[`No sale to record. The courier says this parcel ${words}, so there is no sale to record unless it is sent again.`], 0];
  for (const [state, words] of [["returning", "is coming back"], ["returned", "came back"], ["lost", "is lost"], ["damaged", "is damaged"], ["cancelled", "was cancelled"]]) assert.deepEqual(await at([one(state)]), no(words), state);
  const asks = async (why: string, ...given: Parameters<typeof at>) => { const [lines, listed] = await at(...given); assert.equal(listed, 1, why); assert.match(lines[0], /^No sale recorded\. Sent, ordered 23 Dec 2026\. Until staff/, why); assert.equal(lines[1], "Record the sale", why); };
  await asks("no parcel known", []);
  for (const state of ["booked", "moving", "delivered", "failed", "unknown"]) await asks(state, [one(state)]);
  await asks("sent again", [one("returned"), parcel("delhivery", "2", "moving", { order_ref: "1031" })]);
  await asks("a second number at Shopify that no courier told of", [one("returned")], { tracking: [{ number: "1" }, { number: "9" }] });
  await asks("a courier no longer connected", [one("returned")], {}, ["shopify", "delhivery"]);
  assert.deepEqual(await at([one("cancelled"), one("returned", { parcel_ref: "2" })]), no("came back"));
  start(["sale-not-recorded"], undefined, { channel_orders: [order(1031)] }); fake.broken.add("courier_parcels"); assert.deepEqual(await page(1031), [], "when the parcels cannot be looked up, no sale is asked for");
  // It feeds "Orders that need you" by the same rule.
  start(["sale-not-recorded", "orders-need-you"], undefined, { channel_orders: [order(1031)], courier_parcels: [one("returned")] }); assert.deepEqual(await ask("sales_orders"), []);
});

test("1 · what was paid out and what went to the bank is told to an owner or admin only", async () => {
  const tables = { channel_orders: [order(1029)], online_order_sales: [tie(1029, uuid(700))], courier_parcels: [parcel("shiprocket", "4", "delivered", { order_ref: "#1029", cash_on_delivery: true, collect: "1498.00", picked_up_at: ago(13), delivered_at: ago(11), payout_state: "due" })], gateway_lines: [paid("pay_1", { order_ref: "#1029", settled_at: ago(2) })] };
  const labels = async (role: string, parcels = tables.courier_parcels) => { start(["orders-need-you"], undefined, { ...tables, courier_parcels: parcels }); return facts(await page(1029, role)).map(([label]) => label); };
  for (const role of ["owner", "admin"]) assert.deepEqual(await labels(role), ["Sent", "Delivered", "Cash on delivery", "Paid online"], role);
  for (const role of ["manager", "sales", "staff"]) assert.deepEqual(await labels(role), ["Sent", "Delivered"], role);
  assert.deepEqual(await labels("staff", [{ ...tables.courier_parcels[0], payout_state: "paid", payout_at: ago(1) }]), ["Sent", "Delivered"]);
  assert.deepEqual(await labels("staff", []), [], "nothing else to say, so no heading either");
});

test("with everything on, an order says each thing once, whichever courier and state", async () => {
  const states: [string, object][] = [["booked", {}], ["moving", { last_scan_at: ago(5), state_words: "In Transit · Pune hub" }], ["moving", { last_scan_at: ago(0.2), state_words: "In Transit · Pune hub" }], ["failed", { failure_reason: "Premises closed", tries: 1, state_at: ago(1), last_scan_at: ago(1) }], ["returning", { return_started_at: ago(2), state_words: "In Transit · Pune hub" }],
    ["returned", { returned_at: ago(4), last_scan_at: ago(4) }], ["lost", { state_at: ago(2) }], ["damaged", { state_at: ago(2) }], ["delivered", { delivered_at: ago(3), last_scan_at: ago(3) }]];
  const seen: Record<string, [string, string][]> = {};
  for (const provider of ["delhivery", "shiprocket"]) for (const [at, [state, over]] of states.entries()) {
    start(ALL(), undefined, { inventory_locations: [], company_entities: [], channel_orders: [order(1037, { tracking: [{ number: "59100000001037", company: provider, at: ago(8) }] })], courier_parcels: [parcel(provider, "59100000001037", state, { order_ref: "#1037", booked_at: ago(7), ...(state !== "booked" && { picked_up_at: ago(6) }), ...over })] }); silent();
    const lines = await page(1037), told = facts(lines), name = `${provider} ${state} ${at}`, all = told.map(([, value]) => value).join(" | ");
    seen[name] = told;
    assert.deepEqual(lines.filter(one => one.kind === "values").map(one => one.heading), ["Where it is"], name + ": one block about the parcel");
    assert.doesNotMatch(JSON.stringify(lines), /"parcel"/, "what joins them stays on the server");
    assert.equal(new Set(told.map(([, value]) => value)).size, told.length, name + ": " + JSON.stringify(told));
    for (const words of [/Premises closed/g, /Pune hub/g, /Marked lost/g, /Not picked up|Waiting to be picked up/g]) assert.ok((all.match(words) ?? []).length <= 1, `${name}: ${words}: ${all}`);
    const days = all.match(/\d+ Dec/g) ?? [];
    assert.equal(new Set(days).size, days.length, `${name}: no day is given twice: ${all}`);
  }
  const plain = (name: string) => seen[name].filter(([label]) => label !== "notice");
  assert.deepEqual(plain("delhivery failed 3"), [["Sent", "26 Dec 2026 · Delhivery"], ["Delivery", "Could not be delivered"], ["Courier says", "Premises closed"], ["Tries", "1, the last yesterday at 11:30 am"], ["Waybill", "5910 0000 0010 37"]]);
  assert.deepEqual(plain("delhivery moving 1"), [["Sent", "26 Dec 2026 · Delhivery"], ["Not moving", "No news since 27 Dec 2026 · 5 days"], ["Waybill", "5910 0000 0010 37"], ["Last at", "Pune hub"]]);
  assert.deepEqual(plain("delhivery booked 0"), [["Booked", "25 Dec 2026 · Delhivery"], ["Not moving", "Not picked up · 7 days"], ["Waybill", "5910 0000 0010 37"]]);
  assert.deepEqual(plain("delhivery moving 2"), [["Sent", "26 Dec 2026 · Delhivery"], ["Now", "On the way"], ["Waybill", "5910 0000 0010 37"], ["Last at", "Pune hub"], ["Last scan", "Today, 6:42 am"]], "a waybill is not where it is, so that row stays");
  assert.deepEqual(plain("shiprocket returned 5"), [["Sent", "26 Dec 2026 · Shiprocket"], ["Came back", "Reached you 28 Dec 2026, says the courier"]]);
  assert.deepEqual(plain("shiprocket returning 4"), [["Sent", "26 Dec 2026 · Shiprocket"], ["Coming back", "Left 30 Dec 2026, says the courier"]]);
  assert.deepEqual(plain("shiprocket lost 6"), [["Sent", "26 Dec 2026 · Shiprocket"], ["Not moving", "Marked lost by the courier"]]);
  assert.deepEqual(plain("delhivery delivered 8"), [["Sent", "26 Dec 2026 · Delhivery"], ["Delivered", "29 Dec 2026"], ["Waybill", "5910 0000 0010 37"]]);
});

test("one block about the parcel: with money after it, one note, and every row still there when agent 1 is off", async () => {
  const at = async (on: string[], state: string, over: object = {}, more: Record<string, any[]> = {}) => { start(on, undefined, { inventory_locations: [], company_entities: [], channel_orders: [order(1037)], courier_parcels: [parcel("delhivery", "59100000001037", state, { order_ref: "#1037", picked_up_at: ago(6), ...over })], ...more }); silent(); return (await page(1037)).filter(one => one.kind === "values"); };
  const stuck = { last_scan_at: ago(5), state_words: "In Transit · Pune hub" }, gateway_lines = [paid("pay_1", { order_ref: "#1037", settled_at: ago(2) })];
  const [joined, ...others] = await at(["orders-need-you", "parcels-not-moving", "follow-parcels"], "moving", stuck, { gateway_lines });
  assert.deepEqual([others, joined.heading, joined.values.map(([label]: string[]) => label)], [[], "Where it is", ["Sent", "Not moving", "Waybill", "Last at", "Paid online"]], "the money rows follow");
  assert.equal(joined.note, "From the courier’s own tracking. Threadflo does not contact the courier.", "the note of the most urgent");
  assert.match((await at(["orders-need-you", "follow-parcels"], "moving", stuck))[0].note, /^Each line comes from a connection you switched on/, "nobody more urgent: agent 1's own");
  // Without agent 1: 11 and 17 share a heading, 10 has its own.
  const [alone, ...none] = await at(["parcels-not-moving", "follow-parcels"], "moving", stuck);
  assert.deepEqual([none, alone.heading, alone.values], [[], "Parcel", [["Not moving", "No news since 27 Dec 2026 · 5 days"], ["Waybill", "5910 0000 0010 37"], ["Delhivery says", "In transit · Pune hub"]]]);
  assert.deepEqual((await at(["failed-deliveries", "follow-parcels"], "failed", { failure_reason: "Premises closed" })).map(one => [one.heading, one.values[0]]), [["Delivery", ["Courier says", "Premises closed"]], ["Parcel", ["Waybill", "5910 0000 0010 37"]]]);
  // Two parcels, and only the older one failed: where the newest is stays said.
  const two = await at(["orders-need-you", "failed-deliveries"], "delivered", { delivered_at: ago(1) }, { courier_parcels: [parcel("shiprocket", "2", "delivered", { order_ref: "#1037", picked_up_at: ago(4), delivered_at: ago(1) }), parcel("shiprocket", "1", "failed", { order_ref: "#1037", failure_reason: "Premises closed", observed_at: ago(3) })] });
  assert.deepEqual(two[0].values.slice(0, 4), [["Sent", "28 Dec 2026 · Shiprocket"], ["Delivered", "31 Dec 2026"], ["Delivery", "Could not be delivered"], ["Courier says", "Premises closed"]]);
  // A courier that gives no reason is not made to say one.
  const silentCourier = (await at(["orders-need-you", "failed-deliveries"], "failed"))[0].values.map(([label]: string[]) => label); assert.equal(silentCourier[1], "Delivery"); assert.ok(!silentCourier.includes("Courier says"));
  // No waybill yet: the row to add it stands right under the block, before what other agents add. A refund is money, and keeps its own block.
  start(ALL(), undefined, { inventory_locations: [], company_entities: [], channel_orders: [order(1037, { financial_status: "REFUNDED" })], online_order_sales: [tie(1037, uuid(700))], gateway_lines: [...gateway_lines, paid("rfnd_1", { kind: "refund", payment_ref: "pay_1", state: "failed", happened_at: ago(3) })] }); silent();
  assert.deepEqual((await page(1037)).filter(one => one.kind !== "action").map(one => one.heading ?? one.title), ["Where it is", "Waybill", "Sale recorded", "Refund"]);
});

test("under Sent: the first few are shown only after each order has its one group, and a group left with none is not shown", () => {
  const row = (order?: string) => ({ title: "#" + order, detail: "", ...(order && { order }) }), group = (agent: string, heading: string, orders: string[], over: object = {}) => ({ kind: "group" as const, view: "done" as const, agent, heading, counted: true, rows: orders.map(row), ...over });
  const shown = oneGroupEach([group("failed-deliveries", "could not be delivered", ["1", "1"]), group("parcels-not-moving", "not moving", ["1"]), { ...group("cash-owed", "Cash on delivery", []), counted: undefined, rows: [{ title: "2 cash payouts are late", detail: "" }] },
    group("sale-not-recorded", "with no sale recorded", ["1", "2", "3", "4", "5"], { first: 2, all: "/all" })]) as any[];
  assert.deepEqual(shown.map(one => [one.heading, one.rows.map((each: any) => each.title)]), [["2 could not be delivered", ["#1", "#1"]], ["Cash on delivery", ["2 cash payouts are late"]], ["4 with no sale recorded", ["#2", "#3", "See all"]]]);
  assert.deepEqual(shown[2].rows[2], { title: "See all", detail: "2 more", href: "/all" });
});
