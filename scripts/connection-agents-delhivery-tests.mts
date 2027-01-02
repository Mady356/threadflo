/** Following Delhivery parcels, the payout file and the weight claim file. A made-up Delhivery and a made-up database; no network. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mock, test } from "node:test";
import { actor, business, entity, installFakeDatabase, otherEntity, stores } from "./connection-agents/fake-db.mts";

process.env.PROVIDER_TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
const fake = installFakeDatabase(), reads = globalThis.fetch;
/** What the reader wrote on the connection's own row. The shared made-up database only reads. */
let patches: any[] = [];
globalThis.fetch = (async (input: any, init: any = {}) => {
  const url = new URL(String(typeof input === "string" || input instanceof URL ? input : input.url));
  if (init.method === "PATCH" && url.pathname.endsWith("/provider_connections")) { patches.push(JSON.parse(init.body)); return new Response(null, { status: 204 }); }
  return reads(input, init);
}) as typeof fetch;

const { MOST_WAYBILLS, trackMany, track } = await import("../lib/integrations/providers/delhivery");
const { seal } = await import("../lib/integrations/providers/store");
const { MOST_CALLS, connectDelhivery, disconnectDelhivery, parcelNews, parcelState, readDelhiveryParcels, refreshDelhivery } = await import("../lib/server/connection-agents/readers/delhivery");
const { addWaybill, delhiveryNumbers, otherCourier, waybillPage } = await import("../lib/server/connection-agents/waybills");
const { cutShort, dayCell, moneyCell, waybillCell, weightCell } = await import("../lib/server/connection-agents/courier-file");
const { fileFor, linesFor, listFor, viewFor } = await import("../lib/server/connection-agents/index");
const { MODULES } = await import("../lib/server/connection-agents/modules");
const { AuthError } = await import("../lib/server/auth");

const shop = "example-caps.myshopify.com", account = "Example Caps", token = "fixture-token-0001", now = new Date("2027-01-01T06:00:00Z"), checked = "88880011112222";
// The screens use the clock of the day they are asked. It is held still, so these pass on any day.
mock.timers.enable({ apis: ["Date"], now });
const number = (n: number) => String(12345678000000 + n);
const person = { Name: "Madeup Receiver", Telephone1: ["9000012345"], Telephone2: "", Address1: ["Flat 7 Invented Lane"], Address2: ["Nowhere Nagar"], City: "Pune", PinCode: 411099 };
const shipment = (AWB: string, over: any = {}, status: any = {}) => ({ Shipment: { AWB, Client: account, ReferenceNo: "9000012345", OrderType: "COD", CODAmount: 749, DispatchCount: 0, PickUpDate: "2026-12-29T11:00:00", Consignee: person, SenderName: "x", ...over,
  Status: { Status: "In Transit", StatusType: "UD", StatusDateTime: "2026-12-31T09:12:00", StatusLocation: "Pune_Hub (Maharashtra)", RecievedBy: "Madeup Receiver", Instructions: "Call Madeup Receiver on 90000 12345, Flat 7 Invented Lane 411099, a@b.example", ...status } } });
let sent: { url: URL; init: any }[] = [];
type Answer = (waybills: string[], call: number) => { body?: unknown; status?: number };
const courier = (answer: Answer) => (async (input: any, init: any) => { const url = new URL(String(input)); sent.push({ url, init }); const { body = {}, status = 200 } = answer(url.searchParams.get("waybill")!.split(","), sent.length); return new Response(JSON.stringify(body), { status }); }) as typeof fetch;
const allKnown: Answer = waybills => ({ body: { ShipmentData: waybills.map(one => shipment(one)) } });

const order = (n: number, tracking: unknown[] = [], over: any = {}) => ({ business_id: business, provider: "shopify", provider_account_id: shop, external_order_id: `gid://shopify/Order/${n}`, order_name: "#" + n, placed_at: "2026-12-28T05:00:00Z", cancelled_at: null, fulfilment_status: "FULFILLED", tracking,
  total: 749, currency: "INR", outstanding: 749, payment_methods: ["Cash on Delivery (COD)"], ...over });
const tracked = (...numbers: string[]) => numbers.map(one => ({ number: one, company: "Delhivery", at: "2026-12-28T06:00:00Z" }));
const parcel = (waybill: string, over: any = {}) => ({ business_id: business, provider: "delhivery", provider_account_id: account, parcel_ref: waybill, waybill, courier: "Delhivery", order_ref: null, cash_on_delivery: null, collect: null, state: "moving", state_words: null, state_at: null, booked_at: null, picked_up_at: null,
  delivered_at: null, return_started_at: null, returned_at: null, last_scan_at: null, tries: null, failure_reason: null, risk: null, payout_state: null, payout_at: null, payout_reference: null, payout_amount: null, source: "read", observed_at: "2026-12-30T05:00:00Z", ...over });
let stored: any[] = [];
function start(on: string[], tables: Record<string, any[]> = {}, released = business) {
  process.env.THREADFLO_CONNECTION_AGENTS = released;
  sent = []; stored = []; patches = [];
  const row = (provider: string, id: string) => ({ business_id: business, provider, account_id: id, access_ciphertext: provider === "delhivery" ? seal(token) : "v1:x", last_read_summary: { waybill: checked }, last_error: null, created_at: "2026-12-20T05:00:00Z" });
  fake.reset({ provider_connections: [row("delhivery", account), row("shopify", shop)], accounting_connections: [], meta_ads_connections: [], channel_orders: [], courier_parcels: [], ...tables });
  fake.rpc.connection_agent_switches_of = () => Object.fromEntries(on.map(key => [key, { on: true }]));
  fake.rpc.record_courier_parcels = body => { assert.deepEqual([body.p_business, body.p_provider, body.p_account], [business, "delhivery", account]); stored.push(body); return body.p_parcels.length; };
}
const saved = () => stored.flatMap(one => one.p_parcels);
/** Nothing of the made-up receiver in this text, however it is written. */
const nobody = (value: unknown) => assert.doesNotMatch(JSON.stringify(value), /madeup|receiver|90000|12345,|invented|nowhere|411099|@|flat/i);

test("the provider file can build one request, the tracking read, and no other", async () => {
  sent = [];
  await trackMany(token, [number(1), number(2)], courier(allKnown));
  await track(token, number(1), courier(allKnown));
  for (const { url, init } of sent) {
    assert.equal(url.origin + url.pathname, "https://track.delhivery.com/api/v1/packages/json/");
    assert.deepEqual([[...url.searchParams.keys()], init.method, init.body, init.redirect], [["waybill"], "GET", undefined, "error"]);
    assert.ok(!url.href.includes(token));
  }
  assert.equal(sent[0].url.searchParams.get("waybill"), `${number(1)},${number(2)}`);
  const code = readFileSync("lib/integrations/providers/delhivery.ts", "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/ .*/g, "");
  assert.deepEqual(code.match(/https?:\/\/[^"`]+/g), ["https://track.delhivery.com/api/v1/packages/json/"], "one address");
  assert.equal(code.match(/await http\(/g)?.length, 1, "one place that asks");
  assert.deepEqual(code.match(/method: *"[A-Z]+"/g), ['method: "GET"']);
  assert.doesNotMatch(readFileSync("lib/server/connection-agents/readers/delhivery.ts", "utf8"), /https:\/\/(?!delhivery-express|help\.)|\bhttp\(/, "the reader asks only through it");
});

test("at most 50 waybills, digits only, and an answer about anyone else's parcel is refused", async () => {
  const many = Array.from({ length: 51 }, (_, i) => number(i));
  sent = [];
  await assert.rejects(trackMany(token, many, courier(allKnown)), /1 to 50/);
  await assert.rejects(trackMany(token, [], courier(allKnown)));
  await assert.rejects(trackMany(token, [number(1) + "&x=1"], courier(allKnown)), /digits only/);
  assert.equal(sent.length, 0, "nothing was asked");
  await assert.rejects(trackMany(token, [number(1)], courier(() => ({ body: { ShipmentData: [shipment(number(2))] } }))), /different shipment/);
  await assert.rejects(trackMany(token, [number(1)], courier(() => ({ body: { ShipmentData: [shipment(number(1)), shipment(number(1))] } }))), /different shipment/);
  assert.deepEqual(await trackMany(token, [number(1)], courier(() => ({ body: { Error: "No such waybill" } }))), []);
  for (const body of [{}, { Error: "Service unavailable" }, { Error: "parameter ref_ids/ref_nos or waybill is required" }]) await assert.rejects(trackMany(token, [number(1)], courier(() => ({ body }))), /could not read/);
});

test("every status Delhivery lists has its state, and a new one is not guessed", () => {
  const state = (type: string | null, status: string | null, tries: number | null = 0) => parcelState({ type, status, tries });
  const table: [string, string, string, number?][] = [["UD", "Manifested", "booked"], ["UD", "Not Picked", "booked"], ["UD", "In Transit", "moving"], ["UD", "Pending", "moving"], ["UD", "Pending", "failed", 1], ["UD", "Dispatched", "out_for_delivery", 1], ["DL", "Delivered", "delivered", 1],
    ["RT", "In Transit", "returning", 2], ["RT", "Pending", "returning", 2], ["RT", "Dispatched", "returning"], ["DL", "RTO", "returned"], ["RTO", "RTO", "returned"], ["PP", "Open", "booked"], ["PP", "Scheduled", "booked"], ["PP", "Dispatched", "booked"], ["PU", "In Transit", "returning"], ["PU", "Pending", "returning"],
    ["PU", "Dispatched", "returning"], ["DL", "DTO", "returned"], ["CN", "Canceled", "cancelled"], ["CN", "Closed", "cancelled"], ["UD", "Lost", "lost"], ["UD", "Damaged", "damaged"], ["UD", "Undelivered", "failed"], ["UD", "Something New", "unknown"], ["RT", "Something New", "unknown"]];
  for (const [type, status, want, tries] of table) assert.equal(state(type, status, tries), want, `${type} ${status}`);
  assert.equal(state(null, null), "unknown");
});

test("one answer becomes news: times in India, the hub, the tries, and why it failed", async () => {
  const one = async (over: any, status: any) => parcelNews((await trackMany(token, [number(1)], courier(() => ({ body: { ShipmentData: [shipment(number(1), over, status)] } }))))[0], "#1044");
  const moving = await one({ Scans: [{ ScanDetail: { ScanDateTime: "2026-12-28T10:00:00", ScanType: "UD", Scan: "Manifested", Instructions: "for Madeup Receiver" } }, { ScanDetail: { ScanDateTime: "2026-12-31T09:12:00", ScanType: "UD", Scan: "In Transit" } }] }, {});
  assert.deepEqual(JSON.parse(JSON.stringify(moving)), { ref: number(1), waybill: number(1), courier: "Delhivery", orderRef: "#1044", cashOnDelivery: true, collect: 749, state: "moving", stateWords: "In Transit · Pune Hub", stateAt: "2026-12-31T03:42:00.000Z", bookedAt: "2026-12-28T04:30:00.000Z",
    pickedUpAt: "2026-12-29T05:30:00.000Z", lastScanAt: "2026-12-31T03:42:00.000Z", tries: 0 });
  const failed = await one({ DispatchCount: 2, OrderType: "Pre-paid" }, { Status: "Pending", Instructions: "Customer not available. Called 90000-12345, Madeup" });
  assert.deepEqual([failed.state, failed.tries, failed.cashOnDelivery, failed.collect, failed.failureReason], ["failed", 2, false, undefined, "Customer not available. Called"]);
  const back = await one({ ReturnedDate: "2026-12-31T17:00:00", Scans: [{ ScanDetail: { ScanDateTime: "2026-12-30T10:00:00", ScanType: "RT", Scan: "In Transit" } }] }, { Status: "RTO", StatusType: "DL" });
  assert.deepEqual([back.state, back.stateWords, back.returnStartedAt, back.returnedAt, back.deliveredAt], ["returned", "Returned to origin · Pune Hub", "2026-12-30T04:30:00.000Z", "2026-12-31T11:30:00.000Z", undefined]);
  const done = await one({}, { Status: "Delivered", StatusType: "DL" });
  assert.deepEqual([done.state, done.deliveredAt, done.failureReason], ["delivered", "2026-12-31T03:42:00.000Z", undefined]);
  const booked = await one({}, { Status: "Manifested" });
  assert.deepEqual([booked.state, booked.pickedUpAt, booked.bookedAt], ["booked", undefined, "2026-12-31T03:42:00.000Z"], "its pick-up date is filled in before the pick-up, so it is not believed yet");
  assert.equal((await one({}, { StatusDateTime: "soon" })).stateAt, undefined);
  assert.equal((await one({ DispatchCount: 1 }, { Status: "Pending", Instructions: "x ".repeat(200) })).failureReason!.length <= 120, true);
});

test("nothing that could name the receiver is stored, shown, logged or put in an error", async () => {
  start(["follow-parcels"], { channel_orders: [order(1044, tracked(number(1), number(2), number(3)))] });
  const logs: unknown[][] = [], kept = { log: console.log, error: console.error, warn: console.warn };
  for (const name of ["log", "error", "warn"] as const) console[name] = (...args: unknown[]) => { logs.push(args); };
  let failure: any;
  try {
    await readDelhiveryParcels(business, { now, http: courier(waybills => ({ body: { ShipmentData: waybills.map((one, i) => shipment(one, { DispatchCount: 1, Scans: [{ ScanDetail: { ScanDateTime: "2026-12-31T09:12:00", ScanType: "UD", Scan: "Pending", ScannedLocation: "Flat 7 Invented Lane", Instructions: "Madeup Receiver 9000012345" } }] },
      [{ Status: "Pending" }, { Status: "Delivered", StatusType: "DL" }, { Status: "Call 9000012345", StatusLocation: "Flat 7 Invented Lane" }, { Status: "Pending", StatusLocation: "Madeup Receiver", Instructions: "Code 4 1 1 0 9 9 refused by MADEUP" }][i])) } })) });
    assert.equal(saved().length, 3);
    nobody([stored, patches]);
    start(["follow-parcels"], { channel_orders: [order(1044, tracked(number(1)))] });
    failure = await readDelhiveryParcels(business, { now, http: courier(() => ({ body: { ShipmentData: [shipment("77777777777777")] } })) }).catch(error => error);
  } finally { Object.assign(console, kept); }
  assert.ok(failure instanceof Error);
  nobody([failure.message, failure.stack?.split("\n")[0], patches, logs]);
  assert.equal(logs.length, 0);
  start(["follow-parcels"], { channel_orders: [order(1044, tracked(number(1), number(2), number(3)))] });
  await readDelhiveryParcels(business, { now, http: courier(waybills => ({ body: { ShipmentData: waybills.map(one => shipment(one, { DispatchCount: 1 }, { Status: "Pending" })) } })) });
  assert.equal(saved().length, 3);
  nobody([stored, patches]);
  assert.ok(!JSON.stringify(stored).includes("ReferenceNo") && saved().every(one => one.orderRef === "#1044"), "Delhivery's reference can be a phone number, so it is never kept");
  const reason = saved()[0].failureReason;
  assert.equal(reason, "Call on");
  // And what was stored is what an order shows.
  start(["follow-parcels"], { channel_orders: [order(1044)], courier_parcels: [parcel(number(1), { order_ref: "#1044", state: "failed", tries: 1, failure_reason: reason })] });
  nobody(await linesFor(actor("staff"), "online_order", entity, new URLSearchParams({ id: "1044" }), MODULES, stores));
});

test("nothing is asked of Delhivery while nothing that needs it is on", async () => {
  for (const [on, released] of [[["follow-parcels"], ""], [[], business], [["can-go-today"], business], [["follow-parcels"], `${business}:cash-owed`]] as [string[], string][]) {
    start(on, { channel_orders: [order(1044, tracked(number(1)))] }, released);
    assert.equal(await readDelhiveryParcels(business, { now, http: courier(allKnown) }), null);
    assert.deepEqual([sent.length, stored.length, patches.length], [0, 0, 0]);
  }
  // "Read again now" is then what it always was: the one waybill of the connection.
  start([], { channel_orders: [order(1044, tracked(number(1)))] }, "");
  assert.deepEqual(await refreshDelhivery(business, courier(allKnown)), { ok: true });
  assert.deepEqual(sent.map(one => one.url.searchParams.get("waybill")), [checked]);
  assert.deepEqual([stored.length, patches.length, patches[0].last_read_summary], [0, 1, { waybill: checked, shipmentStatus: "In Transit", statusAt: "2026-12-31T09:12:00" }]);
  assert.ok(!fake.calls.some(call => /channel_orders|courier_parcels|rpc/.test(call.path)), "and the parcel store is not touched");
  // Any of the ones that live on Delhivery is enough, such as the one for failed deliveries.
  start(["failed-deliveries"], { channel_orders: [order(1044, tracked(number(1)))] });
  assert.deepEqual(await readDelhiveryParcels(business, { now, http: courier(allKnown) }), { asked: 2, found: 2, complete: true });
});

test("waybills come from Shopify's sent orders and from the store, each asked about once, finished ones not at all", async () => {
  assert.deepEqual(delhiveryNumbers([{ number: "1234 5678 9012 34", company: "Delhivery Surface" }, { number: "55555555", company: "Blue Dart" }, { number: "abc", company: "Delhivery" }, null, { number: "12345678901234", company: "delhivery" }]), ["12345678901234"]);
  assert.deepEqual([otherCourier([{ number: "1", company: "Blue Dart" }]), otherCourier([{ number: "1", company: "" }]), otherCourier([]), otherCourier([{ company: "Blue Dart" }, { company: "Delhivery" }])], [true, false, false, false]);
  start(["follow-parcels"], { channel_orders: [order(1044, tracked(number(1))), order(1043, tracked(number(2), number(3))), order(1042, tracked(number(4))), order(900, tracked(number(9)), { placed_at: "2026-08-01T05:00:00Z" })],
    courier_parcels: [parcel(number(2), { state: "moving" }), parcel(number(3), { state: "delivered" }), parcel(number(4), { provider: "shiprocket", provider_account_id: "1234567", parcel_ref: "sr-1" }), parcel(number(5), { state: "unknown", source: "scan", order_ref: "#1040" }), parcel(number(6), { state: "returned" })] });
  assert.deepEqual(await readDelhiveryParcels(business, { now, http: courier(allKnown) }), { asked: 4, found: 4, complete: true });
  assert.deepEqual(sent.map(one => one.url.searchParams.get("waybill")), [[checked, number(1), number(2), number(5)].join(",")], "the newest first; not the finished, nor the one Shiprocket booked");
  assert.deepEqual(saved().map(one => [one.ref, one.orderRef]), [[number(1), "#1044"], [number(2), "#1043"], [number(5), undefined]], "the connection's own waybill is not an order's parcel");
  assert.ok(stored.every(one => one.p_source === "read" && one.p_observed_at === now.toISOString()));
});

test("groups of 50, at most 10 calls, and last read moves only after the whole list", async () => {
  const fill = (n: number) => ({ courier_parcels: Array.from({ length: n }, (_, i) => parcel(number(i))) });
  start(["parcels-not-moving"], fill(120));
  assert.deepEqual(await readDelhiveryParcels(business, { now, http: courier(allKnown) }), { asked: 121, found: 121, complete: true });
  assert.deepEqual(sent.map(one => one.url.searchParams.get("waybill")!.split(",").length), [MOST_WAYBILLS, MOST_WAYBILLS, 21]);
  assert.deepEqual([patches.length, patches[0].last_read_at, patches[0].last_error], [1, now.toISOString(), null]);
  start(["parcels-not-moving"], fill(700));
  assert.deepEqual(await readDelhiveryParcels(business, { now, http: courier(allKnown) }), { asked: 500, found: 500, complete: false });
  assert.deepEqual([sent.length, MOST_CALLS, patches.length, "last_read_at" in patches[0]], [10, 10, 1, false], "a list cut short is not a reading");
  for (const [status, message] of [[429, /limiting/], [401, /did not accept/], [500, /could not be read/]] as [number, RegExp][]) {
    start(["parcels-not-moving"], fill(120));
    await assert.rejects(readDelhiveryParcels(business, { now, http: courier((waybills, call) => (call === 2 ? { status } : allKnown(waybills, call))) }), message);
    assert.deepEqual([stored.length, patches.length, "last_read_at" in patches[0]], [1, 1, false], "the first group is kept, and the last reading stays where it was");
    assert.match(patches[0].last_error, message);
  }
  start(["parcels-not-moving"], fill(1));
  await assert.rejects(readDelhiveryParcels(business, { now, http: courier(waybills => ({ body: { ShipmentData: waybills.map(one => shipment(one, { Client: "Another Shop" })) } })) }), /different account/);
  assert.deepEqual([stored.length, "last_read_at" in patches[0]], [0, false]);
  // One Delhivery does not know is stored with no news, and the run is still whole.
  start(["parcels-not-moving"], fill(2));
  assert.deepEqual(await readDelhiveryParcels(business, { now, http: courier(waybills => ({ body: { ShipmentData: waybills.filter(one => one !== number(1)).map(one => shipment(one)) } })) }), { asked: 3, found: 2, complete: true });
  assert.deepEqual(saved().find(one => one.ref === number(1)), { ref: number(1), waybill: number(1), courier: "Delhivery" });
});

test("connecting again is not taken for a reading, and disconnecting removes what was read only where something was released", async () => {
  start(["follow-parcels"], { courier_parcels: [parcel(number(1))] });
  const write = globalThis.fetch, rows: any[] = [];
  globalThis.fetch = (async (input: any, init: any = {}) => {
    if (["POST", "DELETE"].includes(init.method) && String(input).includes("/provider_connections")) { rows.push([init.method, init.body ? JSON.parse(init.body) : null]); return new Response(null, { status: 201 }); }
    return write(input, init);
  }) as typeof fetch;
  try {
    await connectDelhivery({ token, waybill: checked, businessId: business, userId: "u" }, courier((waybills, call) => (call === 2 ? { status: 429 } : allKnown(waybills, call))));
    assert.deepEqual([rows.length, sent.length, patches[0], "last_read_at" in patches[1]], [1, 2, { last_read_at: null, updated_at: patches[0].updated_at }, false]);
    const forgotten: any[] = [];
    fake.rpc.forget_courier = body => { forgotten.push(body); return null; };
    assert.deepEqual(await disconnectDelhivery(business), { revokedAtProvider: false });
    assert.deepEqual([forgotten, rows.length], [[{ p_business: business, p_provider: "delhivery" }], 1]);
    process.env.THREADFLO_CONNECTION_AGENTS = "";
    await disconnectDelhivery(business);
    assert.deepEqual([forgotten.length, rows.at(-1)![0]], [1, "DELETE"]);
  } finally { globalThis.fetch = write; }
});

const onOrder = (id = "1044", role = "staff") => linesFor(actor(role), "online_order", entity, new URLSearchParams({ id }), MODULES, stores);
test("17 on a sent order: it asks for the waybill once, then says what Delhivery says", async () => {
  start(["follow-parcels"], { channel_orders: [order(1044)] });
  assert.deepEqual((await onOrder()).map(({ agent: _, ...line }: any) => line), [{ kind: "values", heading: "Parcel", values: [["Courier", "Delhivery"]], note: "Delhivery cannot list a shop’s parcels, so Threadflo needs each waybill number once." },
    { kind: "row", title: "Waybill", detail: "Not added yet", value: "Add", href: "/sales/orders/online/waybill?id=1044" }]);
  for (const quiet of [order(1044, [], { fulfilment_status: "UNFULFILLED" }), order(1044, [], { cancelled_at: "2026-12-29T05:00:00Z" }), order(1044, [{ number: "1", company: "Blue Dart" }])]) { start(["follow-parcels"], { channel_orders: [quiet] }); assert.deepEqual(await onOrder(), []); }
  start(["follow-parcels"], { channel_orders: [order(1044)], courier_parcels: [parcel("x", { provider: "shiprocket", order_ref: "1044" })] });
  assert.deepEqual(await onOrder(), [], "a parcel booked through Shiprocket is not asked for again");
  start(["follow-parcels"], { channel_orders: [order(1044, tracked("12345678901234"))] });
  assert.deepEqual((await onOrder()).map((line: any) => [line.heading, line.values]), [["Parcel", [["Waybill", "1234 5678 9012 34"], ["Delhivery says", "Not read yet"]]]]);
  const known = async (over: any) => { start(["follow-parcels"], { channel_orders: [order(1044)], courier_parcels: [parcel("12345678901234", { order_ref: "#1044", ...over })] }); return (await onOrder()) as any[]; };
  const [moving] = await known({ state: "moving", state_words: "In Transit · Pune Hub", last_scan_at: "2027-01-01T03:42:00Z" });
  assert.deepEqual([moving.values[1], moving.values[2], moving.note], [["Delhivery says", "In transit · Pune Hub"], ["Last scan", "Today, 9:12 am"], "Read from Delhivery. Threadflo only reads tracking."]);
  assert.deepEqual((await known({ state: "failed", failure_reason: "Customer not available", tries: 2 }))[0].values.slice(1), [["Delhivery says", "Could not be delivered · Customer not available"], ["Tries", "2"]]);
  assert.equal((await known({ state: "returned", state_words: "Returned to origin · Pune Hub" }))[0].values[1][1], "Came back to you");
  assert.equal((await known({ state: "unknown", state_words: "Something New" }))[0].values[1][1], "Something New", "a word Threadflo does not know is Delhivery's own");
  const wrong = await known({ state: "unknown" });
  assert.deepEqual([wrong[0].values[1][1], wrong[1].detail, wrong[1].href], ["It does not know this number", "Delhivery does not know this number. Check it.", "/sales/orders/online/waybill?id=1044"]);
  assert.equal((await known({ state: "unknown", source: "scan" }))[0].values[1][1], "Not read yet");
  start([], { channel_orders: [order(1044)] });
  assert.deepEqual(await onOrder(), []);
});

test("staff add a waybill once, for a sent order, and only while it is on", async () => {
  const add = (waybill: unknown, id = "1044", role = "staff", store = entity) => addWaybill(actor(role), store, id, waybill, stores, now), refused = (run: Promise<unknown>, status: number, message: RegExp) => assert.rejects(run, (error: any) => error instanceof AuthError && error.status === status && message.test(error.message));
  start(["follow-parcels"], { channel_orders: [order(1044), order(1050, [], { fulfilment_status: "UNFULFILLED" })], courier_parcels: [parcel(number(7), { order_ref: "#1023" }), parcel(number(8), { order_ref: "1044" })] });
  assert.deepEqual(await waybillPage(actor("staff"), entity, "1044", stores), { order: "#1044" });
  assert.deepEqual(await add("1234 5678 9012 34"), { ok: true });
  assert.deepEqual([stored[0].p_source, stored[0].p_parcels], ["scan", [{ ref: "12345678901234", waybill: "12345678901234", courier: "Delhivery", orderRef: "#1044", state: "unknown" }]]);
  await add(number(8));
  assert.equal(stored.length, 2, "the same number for the same order is no harm");
  for (const bad of ["", "12ab", "123", 5, null, "12345678,87654321"]) await refused(add(bad), 400, /digits only/);
  await refused(add(number(7)), 409, /already on order #1023/);
  await refused(add(number(1), "1050"), 404, /not sent/);
  await refused(add(number(1), "9999"), 404, /not in Threadflo/);
  await refused(add(number(1), "1044", "staff", otherEntity), 403, /Store/);
  fake.broken.add("record_courier_parcels");
  await refused(add(number(1)), 503, /Try again/);
  assert.equal(stored.length, 2);
  assert.equal(sent.length, 0, "Delhivery is not asked from this page");
  start([], { channel_orders: [order(1044)] });
  await refused(add(number(1)), 404, /Not found/);
  await refused(waybillPage(actor("staff"), entity, "1044", stores), 404, /Not found/);
});

test("the cells of a courier's file are read as they are written, and no further", () => {
  assert.deepEqual(['="12345678901234"', "'12345678901234", "1234 5678 9012 34", "1.23457E+13", "Total", "1234"].map(waybillCell), ["12345678901234", "12345678901234", "12345678901234", null, null, null]);
  assert.deepEqual([cutShort("1.23457E+13"), cutShort("12345678901234")], [true, false]);
  assert.deepEqual(["₹1,498.00", "749", "Rs. 96.5", "+₹175.22 +1390 g", "−₹20", "", "about 5"].map(moneyCell), [1498, 749, 96.5, 175.22, -20, null, null]);
  assert.deepEqual(["2026-12-28", "28/12/2026 10:15", "28-12-26", "05/12/2026", "28 Dec 2026", "28-Dec-26", "2026-12-28T10:00:00", "31/02/2026", "soon"].map(value => dayCell(value)?.slice(0, 10) ?? null), ["2026-12-28", "2026-12-28", "2026-12-28", "2026-12-05", "2026-12-28", "2026-12-28", "2026-12-28", null, null]);
  assert.deepEqual(["500 g", "1.5kg", "500 g dead wt", "450", "x"].map(weightCell), [{ value: 500, unit: "g" }, { value: 1.5, unit: "kg" }, { value: 500, unit: "g" }, { value: 450, unit: null }, null]);
});

const read = (key: string, text: string, role = "owner") => fileFor(actor(role), key, "list", { name: "file.csv", text }, null, MODULES, stores);
const delivered = (waybill: string, ref: string, over: any = {}) => parcel(waybill, { order_ref: ref, state: "delivered", cash_on_delivery: true, collect: 749, delivered_at: "2026-12-24T08:00:00Z", ...over });
const payout = (...rows: string[]) => ["Receiver Name,AWB Number,COD Amount (INR),Remittance Number,Remittance Amount,Processed Date,Bank Transaction ID,Status", ...rows].join("\r\n");
test("18 payout file: matched, stored with its date, reference and amount, and what is not in it is listed", async () => {
  const tables = { channel_orders: [order(1020), order(1021, tracked(number(3))), order(1023), order(1019)], courier_parcels: [delivered(number(1), "#1020"), delivered(number(2), "#1099"), delivered("12345678909012", "#1023"), delivered("12345678904410", "#1019", { collect: 1498, delivered_at: "2026-12-23T08:00:00Z" }),
    delivered(number(20), "#1030", { delivered_at: "2026-12-30T08:00:00Z" }), delivered(number(21), "#1031", { cash_on_delivery: false }), delivered(number(22), "#1032", { payout_state: "paid" }), parcel(number(23))] };
  start(["payout-file"], tables);
  const line = (waybill: string, amount: string, status = "Completed") => `Madeup Receiver,${waybill},"${amount}",RM-77,4000,28/12/2026,UTR00098810,${status}`;
  const view = (await read("payout-file", payout(line(number(1), "749.00"), line(number(1), "749.00"), line(number(2), "700"), line(number(3), "749"), line(number(50), "1,000"), line(number(4), "749", "Pending"), "1.2E+13,1.2E+13,749,RM-77,1,28/12/2026,U,Completed", "Total,,3198,,,,,")))!;
  assert.match(view.context!, /^Delhivery · paid 28 Dec/);
  assert.match(view.top!, /^Read from the file you downloaded from Delhivery One\. 4 parcels, ₹3,198\.00\. Reference ending 8810\. 1 parcel in the file is not paid yet, and is left out\. 1 waybill number was cut short by a spreadsheet program\./);
  assert.equal(view.sections[0].heading, "2 delivered, not in this payout");
  assert.deepEqual(view.sections[0].rows!.map(row => [row.title, row.value, row.href, /waybill ending (\d+)$/.exec(row.detail)![1]]), [["#1023", "₹749", "/sales/orders/online/order?id=1023", "9012"], ["#1019", "₹1,498", "/sales/orders/online/order?id=1019", "4410"]], "not the one delivered after the payout, the paid online, or the one paid before");
  assert.deepEqual([view.sections[1].heading, view.sections[1].rows!.length, view.sections[1].rows![0].value], ["1 paid a different amount", 1, "₹700"]);
  assert.equal(view.bottom, "2 parcels match their orders. 2 parcels are not on any order Threadflo knows. Threadflo never marks an order paid.");
  assert.deepEqual([stored[0].p_source, saved()], ["file", [[number(1), "#1020", 749], [number(2), "#1099", 700], [number(3), "#1021", 749]].map(([ref, orderRef, payoutAmount]) => ({ ref, waybill: ref, orderRef, payoutState: "paid", payoutAt: "2026-12-28T06:30:00.000Z", payoutReference: "UTR00098810", payoutAmount }))]);
  nobody([view, stored]);
  assert.ok(!JSON.stringify(view).includes(number(1)) && !JSON.stringify(view).includes("UTR00098810"), "only the last four characters are shown");
  // A parcel that is known only from the file keeps its place: nothing is stored for a waybill on no order.
  assert.ok(!saved().some(one => one.ref === number(50)));
});

test("18 payout file: a missing column is named, and nothing is kept", async () => {
  const says = async (text: string) => { start(["payout-file"]); const view = (await read("payout-file", text))!; assert.equal(stored.length, 0); return `${view.status} ${view.top}`; };
  assert.match(await says(`AWB Number,Remittance Amount,Processed Date\n${number(1)},4000,2026-12-28`), /A column is missing .*this column: amount paid for each parcel \(COD amount\)\./, "the whole payout is never taken for one parcel's amount");
  assert.match(await says(`AWB Number,City\n${number(1)},Pune`), /these columns: amount paid .*; date it was paid/);
  assert.match(await says(`Order,COD Amount\n1,749`), /this column: waybill number/);
  assert.match(await says(`AWB,COD Amount,COD Amount,Paid Date\n${number(1)},1,2,2026-12-28`), /More than one column could be amount paid/);
  assert.match(await says("PK\u0003\u0004rest"), /Excel file .*save it as CSV/);
  assert.match(await says("hello"), /A column is missing/);
  assert.match(await says(payout("x,123,1,,,28/12/2026,,Completed")), /No paid parcel/);
  // A receipt that gives the day once, above its list.
  start(["payout-file"], { courier_parcels: [parcel(number(1), { order_ref: "#1020" })] });
  const view = (await read("payout-file", `Remittance Processed Date,28 Dec 2026\nBank Transaction ID,UTR00098810\n\nAWB,COD Amount\n${number(1)},749\n`))!;
  assert.match(view.context!, /paid 28 Dec/);
  assert.deepEqual([saved()[0].payoutAt, saved()[0].payoutReference], ["2026-12-28T06:30:00.000Z", "UTR00098810"]);
});

test("18 payout file opens on the last one read, and says nothing before any was", async () => {
  start(["payout-file"], { courier_parcels: [delivered(number(1), "#1020")] });
  const open = () => viewFor(actor(), "payout-file", "list", new URLSearchParams(), null, MODULES, stores);
  const first = (await open())!;
  assert.deepEqual([first.sections, first.actions![0].label], [[], "Choose the payout file"]);
  assert.equal((await listFor(actor(), "delhivery", MODULES, stores)).find(one => one.key === "payout-file")!.count, null, "delivered and unpaid is not news before a payout was read");
  start(["payout-file"], { courier_parcels: [delivered(number(1), "#1020"), delivered(number(2), "#1021", { payout_state: "paid", payout_at: "2026-12-28T06:30:00+00:00", payout_amount: 749 })] });
  const later = (await open())!;
  assert.match(later.context! + later.top!, /last payout read 28 Dec.*1 parcel on your orders, ₹749\.00\./);
  assert.deepEqual(later.sections[0].rows!.map(row => row.title), ["#1020"]);
  assert.equal((await listFor(actor(), "delhivery", MODULES, stores)).find(one => one.key === "payout-file")!.count, "1 not paid out");
});

const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
test("18 weight claim file: charged above entered, 30 days, and a file to download", async () => {
  const text = ["AWB,Updated on,Product,Declared wt.,Charged wt.,Cost and wt. diff,Delivered on,Length (cm),Breadth (cm),Height (cm)",
    `${number(7781)},x,Madeup Receiver,450 g,1500 g,+₹96 +1050 g,${daysAgo(5)},20,15,`, `${number(6420)},x,Cap,450 g dead wt,1 kg,+₹48,${daysAgo(30)},,,`, `${number(1)},x,Cap,450 g,1000 g,+₹48,${daysAgo(31)},,,`, `${number(2)},x,Cap,1000 g,500 g,-₹48,${daysAgo(3)},,,`,
    `${number(3)},x,Cap,500 g,900 g,+₹30,,,,`, `${number(4)},x,Cap,500 g,900 g,+₹20,,,,`, `${number(5)},x,Cap,500 g,900 g,+₹10,,,,`, `${number(6)},x,Cap,,900 g,,,,,`].join("\n");
  start(["weight-claim"], { courier_parcels: [parcel(number(3), { state: "moving" }), parcel(number(4), { state: "delivered", delivered_at: new Date(Date.now() - 60 * 86_400_000).toISOString() })] });
  const view = (await read("weight-claim", text))!, file = view.actions![0] as { kind: string; label: string; name: string; text: string };
  assert.equal(view.sections[0].heading, "3 to claim");
  assert.deepEqual(view.sections[0].rows, [{ title: "Waybill ending 7781", detail: "Charged 1.5 kg · entered 0.45 kg", value: "₹96" }, { title: "Waybill ending 6420", detail: "Charged 1 kg · entered 0.45 kg", value: "₹48" }, { title: "Waybill ending 0005", detail: "Charged 0.9 kg · entered 0.5 kg · delivery day not known", value: "₹10" }]);
  assert.match(view.top!, /2 parcels were delivered more than 30 days ago\. That is too old to claim.* 1 parcel is not delivered yet, and is left out\. 1 line could not be read/);
  assert.match(view.bottom!, /box size is empty.*Threadflo never sends the claim\./);
  assert.deepEqual([file.kind, file.label, file.name.endsWith(".csv")], ["download", "Download the claim file", true]);
  assert.deepEqual(file.text.trim().split("\r\n"), ["AWB Number,Weight mismatch,Declared weight (g),Charged weight (g),Length (cm),Breadth (cm),Height (cm)", `${number(7781)},Charged above the weight entered when booking,450,1500,20,15,`,
    `${number(6420)},Charged above the weight entered when booking,450,1000,,,`, `${number(5)},Charged above the weight entered when booking,500,900,,,`]);
  assert.equal(stored.length, 0, "nothing from this file is kept");
  nobody(view);
});

test("18 weight claim file: a missing column or unit is said, not guessed", async () => {
  const says = async (text: string) => { start(["weight-claim"]); const view = (await read("weight-claim", text))!; return `${view.status} ${view.top}`; };
  assert.match(await says(`AWB,Charged wt.\n${number(1)},900 g`), /this column: declared weight\./);
  assert.match(await says(`AWB,Declared wt.,Wt diff,Charged weight source\n${number(1)},900 g,5 g,x`), /this column: charged weight\./);
  assert.match(await says(`AWB,Declared wt.,Charged wt.\n${number(1)},0.45,1.5`), /no unit .*kg or in grams/);
  start(["weight-claim"]);
  assert.equal((await read("weight-claim", `AWB,Declared wt (kg),Charged wt (kg)\n${number(1)},0.45,1.5`))!.sections[0].rows![0].detail, "Charged 1.5 kg · entered 0.45 kg · delivery day not known");
  start(["weight-claim"]);
  assert.equal((await read("weight-claim", `AWB,Declared wt.,Charged wt.\n${number(1)},450,450`))!.sections[0].heading, "Nothing to claim");
});

test("the two files are for an owner or admin only, and only while switched on", async () => {
  for (const key of ["payout-file", "weight-claim"]) {
    start([key]);
    for (const role of ["staff", "manager"]) {
      assert.equal(await viewFor(actor(role), key, "list", new URLSearchParams(), null, MODULES, stores), null, role);
      await assert.rejects(read(key, "AWB\n1", role), (error: any) => error instanceof AuthError && error.status === 403);
    }
    for (const role of ["owner", "admin"]) assert.ok(await viewFor(actor(role), key, "list", new URLSearchParams(), null, MODULES, stores), role);
    start([]);
    assert.equal(await viewFor(actor(), key, "list", new URLSearchParams(), null, MODULES, stores), null);
    assert.equal(await read(key, "AWB\n1"), null);
  }
});
