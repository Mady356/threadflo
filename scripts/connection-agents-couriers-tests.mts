/** The eight agents that read the parcel store (10 to 16, and 26). Made-up parcels in a made-up database; no network. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { actor, business, entity, installFakeDatabase, noTokensRead, otherBusiness, stores } from "./connection-agents/fake-db.mts";

const fake = installFakeDatabase(), whole = globalThis.fetch;
// The real database gives a thousand rows at a time.
globalThis.fetch = (async (input: any, init: any) => {
  const response = await whole(input, init), url = new URL(String(input?.url ?? input)), rows = await response.clone().json();
  if (!Array.isArray(rows)) return response;
  const from = Number(url.searchParams.get("offset") ?? 0), limit = Math.min(Number(url.searchParams.get("limit") ?? 1000), 1000);
  return new Response(JSON.stringify(rows.slice(from, from + limit)), { status: response.status, headers: { "content-type": "application/json" } });
}) as typeof fetch;

const { linesFor, viewFor, listFor } = await import("../lib/server/connection-agents/index");
const { MODULES } = await import("../lib/server/connection-agents/modules");
const { salesDatabase } = await import("../lib/server/sales-database");
const { oneGroupEach, oneParcel } = await import("../lib/connection-agents/once");
const { settingsOf, agentInfo } = await import("../lib/connection-agents/registry");
const { nth } = await import("../lib/server/connection-agents/agents/failed-deliveries");
const { isHigh } = await import("../lib/server/connection-agents/agents/risky-orders");
const { usualDay } = await import("../lib/server/connection-agents/agents/wallet-low");
const { stuck } = await import("../lib/server/connection-agents/agents/parcels-not-moving");
const { reason, when } = await import("../lib/server/connection-agents/courier-lines");
type Ctx = import("../lib/server/connection-agents/module").AgentContext;

const shop = "example-caps.myshopify.com", now = new Date("2027-01-15T06:00:00Z"), DAY = 86_400_000;
const ago = (days: number, hours = 0) => new Date(now.getTime() - days * DAY - hours * 3_600_000).toISOString();
const KEYS = ["failed-deliveries", "parcels-not-moving", "came-back", "cash-owed", "weight-charges", "risky-orders", "wallet-low", "sending-costs"];
let serial = 0;
const parcel = (order: string | null, state: string, over: object = {}) => ({ business_id: business, provider: "shiprocket", provider_account_id: "sr-1", parcel_ref: "p" + ++serial, waybill: "1234567890" + serial, courier: "Example Express", order_ref: order, cash_on_delivery: true, collect: "1498.00",
  state, state_words: null, state_at: ago(0, 1), booked_at: null, picked_up_at: null, delivered_at: null, return_started_at: null, returned_at: null, last_scan_at: null, tries: null, failure_reason: null, risk: null, charged_grams: null, entered_grams: null,
  freight: null, cash_fee: null, return_freight: null, payout_state: null, payout_at: null, payout_reference: null, payout_amount: null, source: "read", observed_at: now.toISOString(), ...over });
const delhivery = { provider: "delhivery", provider_account_id: "dl-1" };
const line = (over: object = {}) => ({ id: "l1", title: "Trail Cap", option: "Olive", sku: null, variant: "v1", quantity: 1, toSend: 1, total: "749.00", ...over });
const order = (n: number, over: object = {}) => ({ business_id: business, provider: "shopify", provider_account_id: shop, external_order_id: "gid://shopify/Order/555000" + n, order_name: "#" + n, placed_at: ago(3), cancelled_at: null, gone_at: null, is_test: false,
  financial_status: "PENDING", fulfilment_status: "UNFULFILLED", currency: "INR", total: "1498.00", outstanding: "1498.00", payment_methods: ["Cash on Delivery (COD)"], lines: [line()], lines_complete: true, ...over });

/** Every table the eight may read. `connected` says which accounts there are. */
function start(tables: Record<string, any[]> = {}) { fake.reset({ channel_orders: [], courier_parcels: [], courier_weight_differences: [], courier_wallets: [], gateway_lines: [], provider_connections: [], online_order_sales: [], sales_visit_lines: [], ...tables }); }
const ACCOUNTS: [string, string][] = [["shopify", shop], ["shiprocket", "sr-1"], ["delhivery", "dl-1"]];
const context = (key: string, settings = {}, connected = ACCOUNTS): Ctx => ({ actor: actor(), db: salesDatabase(), entity, entities: [entity], now, settings: settingsOf(agentInfo(key)!, settings), connected: new Map(connected) as any, on: new Set([key]), needs: async () => [] });
/** What the screen gets of one agent by itself: its lines, put together as linesFor does (once.ts). */
const ask = async (key: string, slot: "online_orders" | "online_order", params: Record<string, string>, settings = {}, connected = ACCOUNTS): Promise<any[]> =>
  (slot === "online_orders" ? oneGroupEach : oneParcel)((await MODULES[key].lines![slot]!(context(key, settings, connected), new URLSearchParams(params))).map(one => ({ ...one, agent: key }))).map(({ agent: _, ...one }) => one);
const sent = (key: string, settings = {}, connected = ACCOUNTS) => ask(key, "online_orders", { view: "done" }, settings, connected);
const onOrder = (key: string, n: number) => ask(key, "online_order", { id: "555000" + n });
const needs = (key: string, settings = {}) => MODULES[key].needs!(context(key, settings));
const view = (key: string, name: string, params = {}, settings = {}, connected = ACCOUNTS) => MODULES[key].views![name](context(key, settings, connected), new URLSearchParams(params));
const href = (n: number) => "/sales/orders/online/order?id=555000" + n;

test("10 · failed deliveries: the courier's reason and try, on the list and the order, for both couriers", async () => {
  start({ channel_orders: [order(1038), order(1037)], courier_parcels: [
    parcel("1038", "failed", { failure_reason: "Customer not available", tries: 2, state_at: ago(0, 0.5) }), parcel("#1037", "failed", { ...delhivery, failure_reason: "Refused at the door", tries: 1, state_at: ago(1) }),
    parcel("#77", "failed", { state_at: ago(2) }), parcel(null, "failed", { state_at: null, waybill: "99990000123456" }), parcel("#1038", "moving"), parcel("#9", "failed", { observed_at: ago(31) }),
    parcel("#8", "failed", { business_id: otherBusiness }), parcel("#7", "failed", { provider_account_id: "an-older-account" })] });
  assert.deepEqual(await sent("failed-deliveries"), [{ kind: "group", view: "done", heading: "4 could not be delivered", rows: [
    { title: "#1038", detail: "Customer not available · 2nd try", value: "Answer", href: href(1038) }, { title: "#1037", detail: "Refused at the door · 1st try", value: "Answer", href: href(1037) },
    { title: "#77", detail: "No reason given", value: undefined, href: undefined }, { title: "Waybill ending 3456", detail: "No reason given", value: undefined, href: undefined }] }]);
  assert.deepEqual(await ask("failed-deliveries", "online_orders", { view: "to_send" }), []);
  assert.equal(await MODULES["failed-deliveries"].count!(context("failed-deliveries")), "4 to answer");
  assert.deepEqual(await onOrder("failed-deliveries", 1038), [{ kind: "values", heading: "Delivery", values: [["Courier says", "Customer not available"], ["Tries", "2, the last today at 11:00 am"], ["Comes back", "Unless answered, in a day or two"]],
    note: "Ring the customer from Shiprocket. Threadflo keeps no phone number." }, { kind: "action", label: "Answer in Shiprocket", href: "https://app.shiprocket.in", external: true }]);
  const [values, button] = await onOrder("failed-deliveries", 1037);
  assert.deepEqual(values.values, [["Courier says", "Refused at the door"], ["Tries", "1, the last yesterday at 11:30 am"]], "how long Delhivery waits is not known, so it is not said");
  assert.deepEqual([button.label, button.href], ["Answer in Delhivery", "https://one.delhivery.com"]);
  const found = await needs("failed-deliveries");
  assert.deepEqual(found[0], { order: "5550001038", title: "#1038", text: "Could not be delivered · answer today", value: "₹1,498", href: href(1038), what: ["failed delivery", "failed deliveries"], rank: 0 });
  assert.equal(found[2].order, null);
  assert.equal((await sent("failed-deliveries", {}, [["shopify", shop], ["delhivery", "dl-1"]]))[0].rows.length, 1, "only the courier that is connected");
  start({ channel_orders: [order(1038)], courier_parcels: [parcel("#1038", "failed", { tries: 0, state_at: now.toISOString() })] });
  assert.deepEqual((await onOrder("failed-deliveries", 1038))[0].values, [["Courier says", "Could not be delivered"], ["Comes back", "Unless answered, in a day or two"]], "a time that is only the time of reading is not given as the courier's");
  start({ channel_orders: [order(1038)], courier_parcels: [parcel("#1038", "failed", { state_at: ago(5) })] });
  assert.deepEqual((await onOrder("failed-deliveries", 1038))[0].values.at(-1), ["Comes back", "Unless answered, soon"]);
  start({ channel_orders: [order(1038)], courier_parcels: [parcel("#1038", "delivered")] });
  assert.deepEqual([await sent("failed-deliveries"), await onOrder("failed-deliveries", 1038), await needs("failed-deliveries"), await MODULES["failed-deliveries"].count!(context("failed-deliveries"))], [[], [], [], null]);
  assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21].map(nth), ["1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st"]);
  assert.equal(when("2027-01-10T06:00:00Z", now), "on 10 Jan at 11:30 am");
});

test("11 · parcels not moving: each number of days, to the day, and only as far as the courier was asked", () => {
  const settings = { pickupDays: 2, scanDays: 3 }, say = (state: string, over: object, numbers = settings) => stuck(parcel("#1", state, over) as any, numbers, now)?.text ?? null;
  assert.equal(say("booked", { booked_at: ago(1) }), null);
  assert.equal(say("booked", { booked_at: ago(2) }), "Not picked up · 2 days");
  assert.equal(say("booked", { booked_at: ago(2) }, { pickupDays: 3, scanDays: 3 }), null);
  assert.equal(say("booked", {}), null, "no booking date, nothing said");
  for (const state of ["picked_up", "moving", "out_for_delivery"]) {
    assert.equal(say(state, { last_scan_at: ago(2), state_at: ago(9) }), null, state);
    assert.equal(say(state, { last_scan_at: ago(3), state_at: ago(9) }), "No news since 12 Jan · 3 days", state);
  }
  assert.equal(say("moving", { last_scan_at: ago(5), picked_up_at: ago(1) }), null, "being picked up is news");
  assert.equal(say("moving", { last_scan_at: null, state_at: ago(4) }), "No news since 11 Jan · 4 days");
  assert.equal(say("moving", { last_scan_at: null, state_at: null }), null);
  assert.equal(say("moving", { last_scan_at: ago(-1) }), null, "a date still to come");
  assert.equal(say("moving", { last_scan_at: ago(6), observed_at: ago(5) }), null, "nobody asked the courier since, so it is not called stuck");
  assert.equal(say("moving", { last_scan_at: ago(6), observed_at: ago(1) }), "No news since 9 Jan · 5 days");
  assert.equal(say("moving", { last_scan_at: ago(50), observed_at: ago(31) }), null);
  assert.equal(say("lost", { state_at: ago(4) }), "Marked lost by the courier");
  assert.equal(say("damaged", { state_at: ago(30) }), "Marked damaged by the courier");
  assert.equal(say("damaged", { state_at: ago(31) }), null);
  for (const state of ["delivered", "failed", "returning", "returned", "cancelled", "unknown"]) assert.equal(say(state, { booked_at: ago(20), last_scan_at: ago(20) }), null, state);
});
test("11 · parcels not moving: on the list, the order, and for what needs you", async () => {
  start({ channel_orders: [order(1035, { total: "749.00" }), order(1034), order(1030)], courier_parcels: [parcel("#1030", "lost", { state_at: ago(3) }), parcel("#1034", "booked", { booked_at: ago(2) }), parcel("1035", "moving", { ...delhivery, last_scan_at: ago(5) }), parcel("#1", "moving", { last_scan_at: ago(1) })] });
  assert.deepEqual(await sent("parcels-not-moving"), [{ kind: "group", view: "done", heading: "3 not moving", rows: [{ title: "#1035", detail: "No news since 10 Jan · 5 days", value: "₹749", href: href(1035) },
    { title: "#1034", detail: "Not picked up · 2 days", value: "₹1,498", href: href(1034) }, { title: "#1030", detail: "Marked lost by the courier", value: "₹1,498", href: href(1030) }] }]);
  assert.deepEqual((await sent("parcels-not-moving", { pickupDays: 3, scanDays: 6 }))[0].heading, "1 not moving", "the shop's own numbers");
  assert.deepEqual((await onOrder("parcels-not-moving", 1035))[0].values, [["Not moving", "No news since 10 Jan · 5 days"]]);
  assert.deepEqual((await needs("parcels-not-moving")).map(one => [one.title, one.text, one.what[1], one.rank]), [["#1035", "No news since 10 Jan", "parcels not moving", 2], ["#1034", "Not picked up", "parcels not moving", 2], ["#1030", "Marked lost by the courier", "parcels not moving", 2]]);
  assert.equal(await MODULES["parcels-not-moving"].count!(context("parcels-not-moving")), "3");
});

test("12 · came back: the courier's day, never that nobody checked it in, and only so long", async () => {
  start({ channel_orders: [order(1031), order(1028), order(1033)], courier_parcels: [parcel("#1028", "returned", { ...delhivery, returned_at: ago(14) }), parcel("#1031", "returned", { returned_at: ago(2) }), parcel("#5", "returned", { returned_at: ago(15) }),
    parcel("#6", "returned", { state_at: ago(3) }), parcel("#1033", "returning", { return_started_at: ago(4) }), parcel("#4", "returning", { observed_at: ago(40) })] });
  const lines = await sent("came-back");
  assert.deepEqual(lines, [{ kind: "group", view: "done", heading: "3 came back", rows: [{ title: "#1031", detail: "Reached you 13 Jan, says the courier", value: "Check in", href: href(1031) },
    { title: "#6", detail: "Back with you, says the courier", value: "Check in", href: "/sales/sales-returns" }, { title: "#1028", detail: "Reached you 1 Jan, says the courier", value: "Check in", href: href(1028) }] },
    { kind: "group", view: "done", heading: "On the way back", rows: [{ title: "#1033", detail: "Coming back since 11 Jan", value: "₹1,498", href: href(1033) }] }]);
  assert.equal((await sent("came-back", { keepDays: 15 }))[0].heading, "4 came back");
  const detail = await onOrder("came-back", 1031);
  assert.deepEqual(detail, [{ kind: "values", heading: "Came back", values: [["Reached you", "13 Jan, says the courier"]], note: "Stock changes only when you check each piece in." }, { kind: "action", label: "Check the pieces in", href: "/sales/sales-returns" }]);
  assert.equal((await onOrder("came-back", 1033)).length, 1, "nothing to check in while it is on its way");
  const found = await needs("came-back");
  assert.deepEqual(found.map(one => [one.title, one.text, one.rank]), [["#1031", "Came back 13 Jan, says the courier", 3], ["#6", "Came back, says the courier", 3], ["#1028", "Came back 1 Jan, says the courier", 3]]);
  assert.deepEqual(found[0].what, ["parcel that came back", "parcels that came back"]);
  assert.doesNotMatch(JSON.stringify([lines, detail, found]), /not checked in|not yet/i);
});

test("12 · came back: where the sale was recorded from the order, what was taken back is known", async () => {
  const sale = (n: number, over: object = {}) => ({ business_id: business, provider: "shopify", provider_account_id: shop, external_order_id: "gid://shopify/Order/555000" + n, visit_id: "visit-" + n, recorded_at: ago(6), ...over });
  const sold = (n: number, quantity: number, returned: number) => ({ id: "line-" + ++serial, visit_id: "visit-" + n, quantity: quantity.toFixed(3), returned: returned.toFixed(3) });
  const tables = () => ({ channel_orders: [1001, 1002, 1003, 1004, 1005].map(n => order(n)), courier_parcels: [1001, 1002, 1003, 1004, 1005].map(n => parcel("#" + n, "returned", { returned_at: ago(n - 1000) })),
    online_order_sales: [sale(1001), sale(1002), sale(1003), sale(1005, { provider_account_id: "another.myshopify.com" })], sales_visit_lines: [sold(1001, 1, 1), sold(1001, 2, 2), sold(1002, 1, 0), sold(1002, 1, 0), sold(1003, 1, 1), sold(1003, 1, 0), sold(1005, 1, 1)] });
  start(tables());
  const [group] = await sent("came-back");
  assert.deepEqual([group.heading, group.rows.map((row: any) => [row.title, row.detail.split("says the courier")[1]])], ["4 came back", [["#1002", " · not checked in"], ["#1003", ""], ["#1004", ""], ["#1005", ""]]], "gone once every piece was taken back; a part, no sale or another shop's sale says nothing");
  assert.equal(await MODULES["came-back"].count!(context("came-back")), "4");
  assert.deepEqual((await needs("came-back")).map(one => one.title), ["#1002", "#1003", "#1004", "#1005"]);
  assert.deepEqual(await onOrder("came-back", 1001), []);
  assert.deepEqual((await onOrder("came-back", 1002))[0].values, [["Reached you", "13 Jan, says the courier"], ["Checked in", "Not yet"]]);
  assert.deepEqual((await onOrder("came-back", 1003))[0].values, [["Reached you", "12 Jan, says the courier"]]);
  for (const table of ["online_order_sales", "sales_visit_lines"]) { start(tables()); fake.broken.add(table); const [all] = await sent("came-back"); assert.equal(all.heading, "5 came back", table); assert.doesNotMatch(JSON.stringify(all), /not checked in/, table); }
});

test("11 and 13 · a parcel nobody saved again is counted up to the courier's last whole read, and no further", async () => {
  const read = (over: object = {}) => ({ business_id: business, provider: "shiprocket", last_read_at: ago(0, 1), last_read_summary: { parcels: { upTo: ago(0, 1) } }, ...over });
  const parcels = () => [parcel("#1", "moving", { last_scan_at: ago(6), observed_at: ago(6) }), delivered("#2", 12, { observed_at: ago(11) })];
  const say = async (connections: object[]) => { start({ courier_parcels: parcels(), provider_connections: connections }); return [(await sent("parcels-not-moving"))[0]?.rows[0].detail ?? null, (await needs("cash-owed"))[0]?.text ?? null]; };
  const both = ["No news since 9 Jan · 6 days", "Cash not paid out · 12 days"], neither = [null, null];
  assert.deepEqual(await say([read()]), both);
  assert.deepEqual(await say([read({ last_read_at: ago(-5), last_read_summary: { parcels: { upTo: ago(-5) } } })]), both, "never beyond now");
  assert.deepEqual(await say([read({ last_read_at: ago(4), last_read_summary: { parcels: { upTo: ago(4) } } })]), neither, "signed out four days ago: not late yet, as far as anyone asked");
  for (const [why, one] of [["signed in again and read nothing yet", read({ last_read_summary: { shipments: 3 } })], ["never read", read({ last_read_at: null, last_read_summary: null })], ["Delhivery's read says nothing of Shiprocket", read({ provider: "delhivery" })], ["another business", read({ business_id: otherBusiness })]] as [string, object][]) assert.deepEqual(await say([one]), neither, why);
  start({ courier_parcels: parcels() }); fake.broken.add("provider_connections");
  assert.deepEqual(await sent("parcels-not-moving"), [], "not being able to look hides a line and adds none");
  start({ channel_orders: [order(1)], courier_parcels: parcels(), provider_connections: [read()] });
  assert.deepEqual((await onOrder("parcels-not-moving", 1))[0].values, [["Not moving", both[0]]]);
  assert.equal((await view("cash-owed", "list"))!.context, "Shiprocket · updated 10:30 am");
});

const delivered = (n: string, days: number, over: object = {}) => parcel(n, "delivered", { delivered_at: ago(days), payout_state: "due", ...over });
test("13 · cash owed: late is more than the shop's number, and a state not given is not called unpaid", async () => {
  start({ channel_orders: [order(1029), order(1026)], courier_parcels: [delivered("#1029", 10), delivered("#1026", 12, { collect: "2247.00" }), delivered("#3", 9), delivered("#4", 2, { collect: null }), delivered("#5", 40, { payout_state: null }),
    delivered("#6", 20, { payout_state: "paid", payout_at: ago(4), payout_reference: "EXAMPLEUTR004471", payout_amount: "700.00" }), delivered("#7", 20, { payout_state: "paid", payout_at: ago(4), payout_reference: "EXAMPLEUTR004471" }), delivered("#8", 30, { payout_state: "paid" }),
    delivered("#9", 30, { cash_on_delivery: false }), delivered("#10", 30, { cash_on_delivery: null }), delivered("#11", 30, { ...delhivery }), delivered("#12", 30, { observed_at: ago(25) }), parcel("#13", "moving", { payout_state: "due" })] });
  const page = (await view("cash-owed", "list"))!;
  assert.deepEqual([page.title, page.context, page.top], ["Cash on delivery owed", "Shiprocket · updated 11:30 am", "₹6,741 from 5 delivered parcels has not been paid out, says Shiprocket. It gave no amount for 1. Late means more than 9 days after delivery."]);
  assert.deepEqual(page.sections.map(one => [one.heading, one.rows!.map(row => row.title)]), [["2 late", ["#1029", "#1026"]], ["3 due", ["#4", "#3", "#12"]], ["1 not known", ["#5"]], ["Paid out", ["11 Jan", "Date not given"]]]);
  assert.deepEqual(page.sections[0].rows![0], { title: "#1029", detail: "Delivered 5 Jan · 10 days", value: "₹1,498", href: href(1029) });
  assert.deepEqual(page.sections[3].rows![0], { title: "11 Jan", value: "₹2,198.00", detail: "2 parcels · bank reference ending 4471" });
  assert.doesNotMatch(JSON.stringify(page), /EXAMPLEUTR/);
  assert.match(page.bottom!, /Threadflo never marks an order paid\. Ask Shiprocket about the late ones\.$/);
  assert.deepEqual(await sent("cash-owed"), [{ kind: "group", view: "done", heading: "Cash on delivery", rows: [{ title: "2 cash payouts are late", detail: "Cash on delivery not paid out, says Shiprocket", value: "₹3,745", href: "/more/integrations/tells/view?agent=cash-owed&view=list" }] }]);
  assert.equal(await MODULES["cash-owed"].count!(context("cash-owed", { lateDays: 8 })), "3 late");
  assert.deepEqual((await needs("cash-owed")).map(one => [one.title, one.text, one.value, one.rank, one.what[0]]), [["#1029", "Cash not paid out · 10 days", "₹1,498", 5, "late cash payout"], ["#1026", "Cash not paid out · 12 days", "₹2,247", 5, "late cash payout"]]);
});
test("13 · when Shiprocket says nothing of payouts, nothing is late", async () => {
  start({ courier_parcels: [delivered("#1", 40, { payout_state: null }), delivered("#2", 30, { payout_state: null })] });
  const page = (await view("cash-owed", "list"))!;
  assert.match(page.top!, /^Shiprocket has not told Threadflo about payouts/);
  assert.deepEqual(page.sections.map(one => one.heading), ["2 delivered"]);
  assert.deepEqual([await sent("cash-owed"), await needs("cash-owed"), await MODULES["cash-owed"].count!(context("cash-owed"))], [[], [], null]);
  start();
  assert.deepEqual((await view("cash-owed", "list"))!.sections, []);
});

const difference = (ref: string, n: string, charged: number, over: object = {}) => ({ business_id: business, provider: "shiprocket", provider_account_id: "sr-1", parcel_ref: ref, waybill: "1", order_ref: n, charged_grams: charged, entered_grams: 450, extra: "138.00", raised_at: ago(2), state: null, observed_at: ago(0, 2), ...over });
const weighed = (ref: string, n: string, grams: number, over: object = {}) => parcel(n, "delivered", { parcel_ref: ref, charged_grams: grams, ...over });
test("14 · weight charges: 'usually' only from three other parcels of the same one piece", async () => {
  const two = { lines: [line(), line({ id: "l2", option: "Sand", variant: "v2" })] };
  const orders = [order(1), order(2), order(3), order(4), order(5, { lines: [line({ quantity: 2 })] }), order(6, two), order(7, { lines: [line({ variant: "v9", option: "Rust" })] }), order(8, { lines_complete: false })];
  const same = [weighed("a", "#2", 500), weighed("b", "3", 500), weighed("c", "#4", 600)];
  const list = async (differences: object[], parcels: object[]) => { start({ channel_orders: orders, courier_weight_differences: differences, courier_parcels: parcels }); return (await view("weight-charges", "list"))!; };
  const page = await list([difference("x", "#1", 1500), difference("y", "#6", 1000, { extra: null }), difference("z", "#99", 2000, { entered_grams: null, extra: "0" }), difference("q", "#7", 1000, { provider: "delhivery", provider_account_id: "dl-1" })], [weighed("x", "#1", 1500), ...same]);
  assert.deepEqual(page.sections, [{ heading: "3 to question", rows: [{ title: "#1 · Trail Cap · Olive", value: "₹138 extra", href: href(1), detail: "Charged 1.5 kg · usually 0.5 kg" },
    { title: "#6 · 2 pieces", value: undefined, href: href(6), detail: "Charged 1 kg · you entered 0.45 kg" }, { title: "#99", value: undefined, href: undefined, detail: "Charged 2 kg" }] }]);
  assert.equal(page.bottom, "Question these in Shiprocket. Threadflo cannot do it for you.");
  assert.match((await list([difference("x", "#1", 1500)], [weighed("x", "#1", 1500), ...same.slice(0, 2)])).sections[0].rows![0].detail, /you entered 0\.45 kg/, "its own weight does not count towards three");
  assert.match((await list([difference("x", "#1", 1500)], [...same.slice(0, 2), weighed("d", "#5", 500), weighed("e", "#8", 500)])).sections[0].rows![0].detail, /you entered/, "two pieces, or an order not read whole, say nothing of one piece");
  assert.match((await list([difference("x", "#1", 1500)], [...same, weighed("d", "#4", 500)])).sections[0].rows![0].detail, /you entered/, "nor does an order sent in two parcels");
  assert.match((await list([difference("x", "#1", 1500)], [...same, weighed("d", "#4", 500, { state: "cancelled" })])).sections[0].rows![0].detail, /usually/, "a cancelled booking is not a second parcel");
  const heavy = await list([difference("x", "#1", 500)], same);
  assert.deepEqual([heavy.top, heavy.sections[0].heading], ["No weight charge to question.", "Charged at the usual weight"]);
  const done = await list([difference("x", "#1", 1500, { state: "Auto Accepted" }), difference("y", "#6", 1500, { state: "Dispute available" })], []);
  assert.deepEqual(done.sections.map(one => one.heading), ["1 to question", "Already answered"]);
  assert.match(done.sections[1].rows![0].detail, /Shiprocket says: Auto Accepted$/);
  assert.equal(await MODULES["weight-charges"].count!(context("weight-charges")), "1 to question");
  assert.deepEqual((await list([], [])).sections, []);
});

test("15 · risky orders: only Shiprocket's high band, only cash on delivery, only before it is sent", async () => {
  const say = async (stored: object, ...parcels: object[]) => { start({ channel_orders: [order(1043, stored)], courier_parcels: parcels }); return onOrder("risky-orders", 1043); };
  const high = parcel("#1043", "booked", { risk: "High" });
  assert.deepEqual(await say({}, high), [{ kind: "notice", tone: "attention", title: "Shiprocket marks this order high risk", text: "Ring to confirm before you send it, or ask for part of the money first. The risk band is Shiprocket’s own, “High”. Threadflo only shows it." }]);
  assert.equal((await say({}, parcel("1043", "unknown", { risk: "HIGH_RISK" }))).length, 1);
  for (const risk of [null, "", "Low", "medium", "Not high"]) assert.deepEqual(await say({}, parcel("#1043", "booked", { risk })), [], String(risk));
  assert.deepEqual(await say({ outstanding: "0", financial_status: "PAID" }, high), [], "paid");
  assert.deepEqual(await say({ payment_methods: ["UPI"] }, high), [], "not cash on delivery");
  assert.deepEqual(await say({ fulfilment_status: "FULFILLED" }, high), [], "sent");
  assert.deepEqual(await say({ cancelled_at: ago(1) }, high), [], "cancelled");
  assert.deepEqual(await say({}, parcel("#1043", "moving", { risk: "High" })), [], "the courier already has it");
  assert.deepEqual(await say({}, parcel("#1043", "booked", { ...delhivery, risk: "High" })), [], "the band is Shiprocket's");
  assert.deepEqual([isHigh("Very high"), isHigh("highway")], [true, false]);
});

test("16 · the wallet: below a usual day, from a fresh balance and enough days to tell", async () => {
  const days = [1, 1, 2, 2, 3].map(day => parcel(null, "moving", { booked_at: ago(day), freight: "550.00" })), wallet = (over = {}) => ({ business_id: business, provider: "shiprocket", provider_account_id: "sr-1", balance: "212.00", observed_at: ago(0, 3), ...over });
  const say = async (wallets: object[], parcels: object[] = days, params = { view: "to_send" }) => { start({ courier_wallets: wallets, courier_parcels: parcels }); return ask("wallet-low", "online_orders", params); };
  assert.deepEqual(await say([wallet()]), [{ kind: "notice", tone: "attention", title: "Shiprocket wallet: ₹212", text: "A usual day’s labels cost about ₹1,100. Add money before you book." }]);
  assert.equal(await MODULES["wallet-low"].count!(context("wallet-low")), "₹212 left");
  assert.equal((await say([wallet({ observed_at: ago(2) })])).length, 1);
  for (const [why, wallets, parcels, params] of [["not below", [wallet({ balance: "1100.00" })]], ["too old", [wallet({ observed_at: ago(2, 1) })]], ["none", []], ["no balance", [wallet({ balance: null })]], ["Delhivery's", [wallet({ provider: "delhivery" })]],
    ["two days", [wallet()], days.slice(0, 4)], ["four parcels", [wallet()], days.slice(1)], ["under Sent", [wallet()], days, { view: "done" }]] as [string, object[], object[]?, any?][]) assert.deepEqual(await say(wallets, parcels, params), [], why);
  start({ courier_parcels: days });
  fake.broken.add("courier_wallets");
  assert.deepEqual(await ask("wallet-low", "online_orders", {}), [], "the table is not there yet");
  const p = (day: number, freight: number | null, state = "moving") => ({ state, booked_at: ago(day), freight }) as any;
  assert.equal(usualDay([p(0, 9000), p(1, 100), p(2, 100), p(3, 400), p(4, 300), p(5, 200, "cancelled"), p(6, null), p(31, 9000), p(4, 100)], now), 250, "the middle of the days: not today, cancelled, unpriced or long ago");
});

test("26 · sending costs: a month in India, each rupee once, and never called anything but costs", async () => {
  const at = "2026-12-10T06:00:00Z", p = (state: string, over: object = {}) => parcel(null, state, { booked_at: at, freight: "70.00", cash_on_delivery: false, ...over });
  const parcels = [p("delivered", { cash_fee: "20.00", cash_on_delivery: true }), p("moving"), p("returned", { return_freight: "65.00", cash_on_delivery: true }), p("returning", { return_freight: "65.00" }), p("cancelled"),
    p("delivered", { booked_at: "2026-11-30T18:30:00.000Z" }), p("delivered", { booked_at: "2026-11-30T18:29:00.000Z" }), p("delivered", { booked_at: null, picked_up_at: at }), p("delivered", delhivery)];
  const pay = (ref: string, over: object = {}) => ({ business_id: business, line_ref: ref, kind: "payment", payment_ref: null, order_ref: null, amount: "1498.00", fee: "35.40", tax: "5.40", method: "upi", state: "captured", happened_at: at, settlement_ref: null, settled_at: null, bank_reference: null, answer_by: null, reason: null, observed_at: at, ...over });
  const gateway_lines = [pay("a"), pay("b", { state: "failed" }), pay("c", { kind: "refund" }), pay("d", { happened_at: "2027-01-02T06:00:00Z" })], all: [string, string][] = [...ACCOUNTS, ["razorpay", "rz-1"]];
  start({ courier_parcels: parcels, gateway_lines });
  const page = (await view("sending-costs", "month", { month: "2026-12" }, {}, all))!;
  assert.equal(page.context, "December 2026 · 6 parcels");
  assert.deepEqual(page.sections, [{ heading: "₹605 in all · ₹101 a parcel", rows: [{ title: "Freight", value: "₹280", detail: "4 parcels" }, { title: "Cash-on-delivery fees", value: "₹20", detail: "1 parcel" },
    { title: "Parcels that came back", value: "₹270", detail: "2 parcels, both ways" }, { title: "Payment fees", value: "₹35", detail: "Razorpay, with GST · 1 payment" }] }], "the tax is already in the fee");
  assert.equal(page.bottom, "1 of the 2 that came back was cash on delivery.");
  assert.match(page.top!, /Costs only\. This is not profit\.$/);
  assert.doesNotMatch(JSON.stringify(page).replace("This is not profit.", ""), /profit|margin|earn/i);
  assert.deepEqual([page.actions, page.more!.map(one => one.label)], [undefined, ["November 2026", "January"]]);
  assert.doesNotMatch(JSON.stringify((await view("sending-costs", "month", { month: "2026-12" }))!.sections), /Razorpay/, "only when it is connected");
  for (const month of ["", "2027-02", "2026-13", "nonsense"]) assert.equal((await view("sending-costs", "month", { month }))!.context, "January · 0 parcels", month);
  start({ courier_parcels: [p("delivered"), p("delivered", { freight: null }), p("returned")], gateway_lines });
  const part = (await view("sending-costs", "month", { month: "2026-12" }))!.sections[0];
  assert.deepEqual([part.heading, part.rows!.map(row => row.detail)], ["₹140 known so far", ["2 parcels · cost not given for 1", "1 parcel, both ways · cost not given in full for 1"]], "no average from part of the costs");
  start({ courier_parcels: [p("moving", { freight: null })] });
  assert.deepEqual((await view("sending-costs", "month", { month: "2026-12" }))!.sections[0].rows, [{ title: "Freight", value: "Not given", detail: "1 parcel" }], "a cost nobody gave is not ₹0");
  start({ courier_parcels: [p("delivered")], gateway_lines });
  fake.broken.add("gateway_lines");
  assert.match((await view("sending-costs", "month", { month: "2026-12" }, {}, all))!.bottom!, /could not be read, so they are not in this sum/);
});

test("more parcels than one answer gives are all counted", async () => {
  start({ courier_parcels: Array.from({ length: 1203 }, () => delivered("#2", 20)) });
  assert.equal(await MODULES["cash-owed"].count!(context("cash-owed")), "1203 late");
  assert.ok(fake.calls.every(call => call.path.length < 6000));
  start({ courier_parcels: Array.from({ length: 450 }, (_, i) => parcel("#" + i, "failed")) });
  await sent("failed-deliveries");
  assert.ok(fake.calls.every(call => call.path.length < 6000), "no address grows with the number of parcels");
});

function released(on: string[], tables = {}) {
  process.env.THREADFLO_CONNECTION_AGENTS = business;
  start({ provider_connections: ACCOUNTS.map(([provider, account_id]) => ({ business_id: business, provider, account_id })), accounting_connections: [], meta_ads_connections: [], ...tables });
  fake.rpc.connection_agent_switches_of = () => Object.fromEntries(on.map(key => [key, { on: true }]));
}
// These go through the real clock, so their parcels are dated from it.
const real = (days: number) => new Date(Date.now() - days * DAY).toISOString(), fresh = { observed_at: real(0) };
const live = () => ({ channel_orders: [order(1038), order(1031), order(1029)], courier_parcels: [parcel("#1038", "failed", { ...fresh, state_at: real(1) }), parcel("#1031", "returned", { ...fresh, returned_at: real(2) }), parcel("#1029", "delivered", { ...fresh, delivered_at: real(12), payout_state: "due" })] });
test("each works alone, all work together, and money is for an owner or admin only", async () => {
  const done = new URLSearchParams({ view: "done" });
  for (const [key, text] of [["failed-deliveries", "1 could not be delivered"], ["came-back", "1 came back"], ["cash-owed", "Cash on delivery"]]) {
    released([key], live());
    const lines = await linesFor(actor(), "online_orders", entity, done, MODULES, stores) as any[];
    assert.deepEqual(lines.map(one => [one.agent, one.heading ?? one.title]), [[key, text]]);
    assert.ok(noTokensRead(fake));
  }
  released(["orders-need-you", ...KEYS], live());
  assert.deepEqual((await linesFor(actor(), "sales_orders", entity, new URLSearchParams(), MODULES, stores) as any[]).map(one => [one.title, one.detail]), [["3 online orders need you", "1 failed delivery · 1 parcel that came back · 1 late cash payout"]]);
  released(["orders-need-you", ...KEYS], live());
  assert.deepEqual((await linesFor(actor("staff"), "sales_orders", entity, new URLSearchParams(), MODULES, stores) as any[]).map(one => one.title), ["2 online orders need you"]);
  assert.ok((await linesFor(actor("staff"), "online_orders", entity, done, MODULES, stores)).every(one => one.agent !== "cash-owed"));
  for (const [key, name] of [["cash-owed", "list"], ["weight-charges", "list"], ["sending-costs", "month"]]) {
    assert.equal(await viewFor(actor("manager"), key, name, new URLSearchParams(), entity, MODULES, stores), null, key);
    assert.ok(await viewFor(actor("admin"), key, name, new URLSearchParams(), entity, MODULES, stores), key);
  }
  assert.ok((await listFor(actor("staff"), "shiprocket", MODULES, stores)).every(one => !["cash-owed", "weight-charges", "wallet-low", "sending-costs"].includes(one.key)));
  released([], live());
  for (const slot of ["online_orders", "online_order", "sales_orders"] as const) assert.deepEqual(await linesFor(actor(), slot, entity, done, MODULES, stores), []);
  assert.ok(fake.calls.every(call => !/courier_|gateway_|channel_orders/.test(call.path)), "off: no parcel is read");
  released(KEYS);
  fake.broken.add("courier_parcels");
  assert.deepEqual(await linesFor(actor(), "online_orders", entity, done, MODULES, stores), [], "the store cannot be read: nothing is said");
});

test("nothing a customer could be known by reaches a line, even if a row held it", async () => {
  const secret = { customer_name: "Made-up Person", phone: "9000000001", email: "person@example.test", address: "1 Example Lane", pincode: "560001" };
  const dirty = (one: object) => ({ ...one, ...secret, state_words: "call 9000000001" });
  const tables = { channel_orders: [dirty(order(1)), dirty(order(2)), dirty(order(3))], courier_parcels: [parcel("#1", "failed", { failure_reason: "Not reachable on +91 90000 00001, person@example.test", tries: 1 }), parcel("#2", "returned", { returned_at: ago(1) }), parcel("#3", "booked", { booked_at: ago(4), risk: "High" }),
    delivered("#2", 20), parcel("#2", "returning"), parcel("#2", "lost"), parcel("#2", "delivered", { booked_at: ago(1), freight: "70.00" })].map(dirty), courier_weight_differences: [dirty(difference("x", "#1", 1500))], courier_wallets: [] };
  start(tables);
  const said: unknown[] = [];
  for (const key of KEYS) {
    const module = MODULES[key];
    for (const slot of Object.keys(module.lines ?? {}) as ("online_orders" | "online_order")[]) for (const id of ["5550001", "5550002", "5550003"]) said.push(await ask(key, slot, { view: "done", id }));
    for (const name of Object.keys(module.views ?? {})) said.push(await view(key, name));
    if (module.needs) said.push(await needs(key));
  }
  const text = JSON.stringify(said);
  assert.match(text, /Not reachable on/);
  assert.doesNotMatch(text, /Made-up Person|90000|example\.test|Example Lane|560001/);
  assert.equal(reason({ failure_reason: " 9000000001 " }), null);
  assert.ok(fake.calls.filter(call => /courier_/.test(call.path)).every(call => !/select=\*/.test(call.path)), "only named columns are asked for");
  // No jargon and no name for what these are, in the words themselves.
  assert.doesNotMatch(text, /\b(?:NDR|RTO|COD|AWB|SKU|remittance|agent)\b(?!=)/);
});

test("none of the eight can call a provider", () => {
  for (const file of [...KEYS.map(key => `agents/${key}`), "courier-lines"]) {
    const code = readFileSync(new URL(`../lib/server/connection-agents/${file}.ts`, import.meta.url), "utf8");
    assert.doesNotMatch(code, /\bfetch\(|integrations\/providers|\.rpc\(|\.insert\(|\.update\(|\.upsert\(|\.delete\(/, file);
  }
});
