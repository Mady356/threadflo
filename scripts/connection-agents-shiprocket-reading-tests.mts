/** Reading Shiprocket for the agents: what is kept, what never is, and that nothing is read while they are off. Made-up data; no network. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { NextRequest } from "next/server";
import { business, otherBusiness, userId } from "./connection-agents/fake-db.mts";
import { BUYER, account, database, email, newsId, order, password, private_, shiprocket, type Row } from "./connection-agents/shiprocket-fixture.mts";

const provider = await import("../lib/integrations/providers/shiprocket");
const { open, seal, summaryFor } = await import("../lib/integrations/providers/store");
const { ONE_ORDER_LIMIT, readDue, readForAgents } = await import("../lib/server/connection-agents/readers/shiprocket");
const pick = await import("../lib/server/connection-agents/readers/shiprocket-parcels");
const news = await import("../lib/server/connection-agents/courier-news");
const push = await import("../app/api/parcel-news/[id]/route");
const timer = await import("../app/api/integrations/couriers/timer/route");
const { middleware } = await import("../middleware");

const now = new Date("2027-01-01T06:30:00Z"), http = shiprocket.http, hour = 3_600_000;
const connection = (over: Row = {}): Row => ({ business_id: business, provider: "shiprocket", connected_by: userId, account_id: account, account_name: email, access_ciphertext: seal("token-made-up-1"), refresh_ciphertext: null, access_expires_at: new Date(Date.now() + 100 * hour).toISOString(),
  refresh_expires_at: null, granted_scope: ["unscoped_token"], last_read_at: null, last_read_summary: null, last_error: null, created_at: "2026-12-20T05:00:00Z", updated_at: "2026-12-31T05:00:00Z", ...over });
function start(over: Row = {}, released = business, switches?: Record<string, { on: boolean }>) { process.env.THREADFLO_CONNECTION_AGENTS = released; database.reset(switches); shiprocket.reset(); database.tables.provider_connections = [connection(over)]; }
const row = () => database.tables.provider_connections[0], parcel = (ref: string) => database.tables.courier_parcels.find(one => one.parcel_ref === ref)!;
const read = (until = Date.now() + 60_000) => readForAgents(business, { http, now: () => now, until });
const clean = (what: unknown, more: string[] = []) => { const text = JSON.stringify(what); for (const secret of [...private_, ...more]) assert.ok(!text.includes(secret), secret + " is never kept"); };
const fails = async (run: () => Promise<unknown>) => { try { await run(); } catch (error) { return error as { code?: string; message: string }; } assert.fail("should have failed"); };

test("every status on both of Shiprocket's lists", () => {
  const orders: Record<string, number[]> = { unknown: [1, 2, 8, 10, 11, 21, 22, 23, 24, 28, 31, 42, 47, 49, 52, 57, 999], booked: [3, 4, 12, 13, 14, 34, 35, 62, 69, 70, 71, 72, 73, 74, 75, 76, 80, 81, 82, 83], picked_up: [51, 61], moving: [6, 20, 37, 43, 44, 58, 59, 60, 64, 65, 66, 67], out_for_delivery: [19],
    delivered: [7, 38, 41], failed: [36, 89], returning: [15, 25, 32, 45, 46, 48, 50, 55, 87, 90], returned: [9, 16, 17, 26, 68], lost: [33, 88], damaged: [39, 40, 53], cancelled: [5, 18, 27, 29, 30, 54] };
  for (const [state, codes] of Object.entries(orders)) for (const code of codes) assert.equal(pick.orderState(code), state, "order status " + code);
  const shipments: Record<string, number[]> = { unknown: [11, 43, 47, 73, 91, 94, 95, 999], booked: [1, 2, 3, 4, 5, 13, 15, 19, 20, 27, 52, 59, 60, 61, 62, 63, 67, 68, 71, 72, 79, 80, 81, 83, 88, 89], picked_up: [42, 51], moving: [6, 18, 22, 38, 39, 48, 49, 50, 54, 55, 56, 57, 84, 85, 86, 90], out_for_delivery: [17, 82],
    delivered: [7, 23, 26, 96], failed: [21, 77], returning: [9, 40, 41, 46, 74, 75, 78], returned: [10, 14], lost: [12, 76, 93], damaged: [24, 25, 44, 87], cancelled: [8, 16, 45] };
  for (const [state, codes] of Object.entries(shipments)) for (const code of codes) assert.equal(pick.shipmentState(code), state, "shipment status " + code);
  // Nothing on Shiprocket's published lists is missing above.
  const listed = (lists: Record<string, number[]>) => new Set(Object.values(lists).flat());
  for (let n = 1; n <= 90; n += 1) if (![56, 63, 77, 78, 79, 84, 85, 86].includes(n)) assert.ok(listed(orders).has(n), "order status " + n);
  for (let n = 1; n <= 96; n += 1) if (![28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 53, 58, 64, 65, 66, 69, 70, 92].includes(n)) assert.ok(listed(shipments).has(n), "shipment status " + n);
  assert.deepEqual([15, 9].map(code => [pick.orderState(code), pick.shipmentState(code)]), [["returning", "booked"], ["returned", "returning"]], "the same number means different things on the two lists");
  assert.equal(pick.shipmentState("7"), "delivered"); assert.equal(pick.shipmentState("NA"), "unknown"); assert.equal(pick.orderState(""), "unknown");
  assert.deepEqual([7, 18, 21, 3, 12, 8].map(code => pick.shipmentState(code, true)), ["returned", "returning", "returning", "unknown", "lost", "cancelled"], "a customer's return is brought to the shop");
});

test("times, money, weights and words, each as Shiprocket writes it", () => {
  for (const given of ["2026-12-30 16:10:00", "30 Dec 2026, 04:10 PM", "30 Dec 2026 04:10 PM", "30th Dec 2026 04:10 PM", "30 12 2026 16:10:00", "2026-12-30T10:40:00Z", "30 December 2026 16:10"]) assert.equal(pick.indiaTime(given), "2026-12-30T10:40:00.000Z", given);
  assert.equal(pick.indiaTime("2026-12-30"), "2026-12-29T18:30:00.000Z"); assert.equal(pick.indiaTime("1 Jan 2027, 12:05 AM"), "2026-12-31T18:35:00.000Z");
  for (const none of ["", null, undefined, "NA", "0000-00-00 00:00:00", "04 Sep, 11:30 AM", "2026-02-30", "2026-13-01", "yesterday", 5]) assert.equal(pick.indiaTime(none), undefined, String(none));
  assert.deepEqual([pick.rupees("1,498.50"), pick.rupees("-20"), pick.rupees(""), pick.rupees(null), pick.rupees("free")], [1498.5, -20, undefined, undefined, undefined]);
  assert.deepEqual([pick.grams("0.5"), pick.grams(1.5), pick.grams("0"), pick.grams(""), pick.grams("heavy")], [500, 1500, undefined, undefined, undefined]);
  assert.equal(pick.words("Customer not available, call 90000 12345 or +91-9000012345 at 400099, a@b.test"), "Customer not available, call or at , ".trim()); assert.equal(pick.words("x".repeat(200))!.length, 120);
  assert.equal(pick.words("3rd try failed, 12345 pcs"), "3rd try failed, 12345 pcs"); assert.equal(pick.words("N/A"), undefined); assert.equal(pick.indiaDay(new Date("2026-12-31T19:00:00Z")), "2027-01-01");
});

test("a whole read: every field the agents need, and nothing a buyer could be known by", async () => {
  start(undefined, business, { "cash-owed": { on: true } });
  shiprocket.orders = [order(10042), order(10038, { status: "UNDELIVERED", status_code: 36 }), order(10029, { status: "DELIVERED", status_code: 7, picked_up_date: "2026-12-20 09:00:00", shipments: [{ id: 1, courier: "Xpress", awb: "AWB29", weight: 0.5, delivered_date: "2026-12-21 13:00:00" }] }),
    order(10031, { status: "RTO DELIVERED", status_code: 16, rto_reason: "Refused at the door", shipments: [{ id: 2, awb: "AWB31", rto_initiated_date: "2026-12-24 10:00:00", rto_delivered_date: "2026-12-28 15:00:00" }] }), order(10043, { status: "NEW", status_code: 1, shipments: [{ id: 3, awb: "", weight: 0 }] }), order(10044, { payment_method: "prepaid", cod: 0, rto_risk: "" })];
  shiprocket.failed = { pending: [{ id: 10038, shipment_id: 60038, awb_code: "AWB10038", attempts: 2, reason: "Customer not available 9000012345", ndr_raised_at: "2026-12-30 11:05:00", status_code: 36, status: "UNDELIVERED", channel_order_id: "#1038", payment_method: "cod", product_price: 749, courier: "Xpress", ...BUYER, history: [{ comment: "Spoke to Meena" }] }] };
  shiprocket.weights = [{ id: 7, awb_code: "AWB26", order_id: 10026, channel_order_id: "#1026", applied_weight: 0.5, charged_weight: 1.5, total_applied_amount: 70, total_charged_amount: 208, weight_discrepancy_date: "2026-12-27 10:00:00", product_details_name: "Trail Cap", ...BUYER }, { id: 8, order_id: 10027 }];
  shiprocket.single[10029] = { id: 10029, channel_order_id: "#1029", ...BUYER, status: "DELIVERED", status_code: 7, payment_method: "cod", cod: 1, is_return: 0, total: "1498", updated_at: "30 Dec 2026 04:10 PM", shipments: { id: 1, awb: "AWB29", awb_assign_date: "2026-12-19 18:00:00", delivered_date: "21 Dec 2026 01:00 PM", weight: "0.5" },
    awb_data: { awb: "AWB29", charged_weight: "1", applied_weight: "0.5", charges: { freight_charges: "70.80", cod_charges: "35", charged_weight_amount_rto: "" } }, remittance_date: "2026-12-28", remittance_utr: "UTRMADEUP4471", remittance_status: "", others: { shipping_phone: BUYER.customer_phone }, refund_detail: { account_number: "000111222333" } };
  assert.deepEqual(await read(), { ok: true, parcels: 6, asked: 1, finished: true });
  assert.deepEqual(parcel("10042"), { business_id: business, provider: "shiprocket", provider_account_id: account, parcel_ref: "10042", waybill: "AWB10042", courier: "Delhivery Surface", order_ref: "#1042", cash_on_delivery: true, collect: 1498, risk: "High", enteredGrams: 500, lastScanAt: "2026-12-30T10:40:00.000Z", state: "moving", state_words: "IN TRANSIT", state_at: "2026-12-30T10:40:00.000Z", failure_reason: null });
  const failed = parcel("10038"); assert.deepEqual([failed.state, failed.failure_reason, failed.tries, failed.order_ref, failed.collect], ["failed", "Customer not available", 2, "#1038", 1498]);
  const paid = parcel("10029"); assert.deepEqual([paid.state, paid.deliveredAt, paid.pickedUpAt, paid.bookedAt, paid.freight, paid.cashFee, paid.chargedGrams, paid.enteredGrams, paid.payout_state, paid.payoutAt, paid.payoutReference, paid.payoutAmount], ["delivered", "2026-12-21T07:30:00.000Z", "2026-12-20T03:30:00.000Z", "2026-12-19T12:30:00.000Z", 70.8, 35, 1000, 500, "paid", "2026-12-27T18:30:00.000Z", "UTRMADEUP4471", undefined]);
  const back = parcel("10031"); assert.deepEqual([back.state, back.returnStartedAt, back.returnedAt, back.deliveredAt, back.failure_reason], ["returned", "2026-12-24T04:30:00.000Z", "2026-12-28T09:30:00.000Z", undefined, "Refused at the door"]);
  const unsent = parcel("10043"); assert.deepEqual([unsent.state, unsent.risk, unsent.waybill, unsent.bookedAt, unsent.cash_on_delivery], ["unknown", "High", undefined, undefined, true], "an order not booked yet still has its risk band");
  const prepaid = parcel("10044"); assert.deepEqual([prepaid.cash_on_delivery, prepaid.collect, prepaid.risk, prepaid.payout_state], [false, undefined, undefined, undefined]);
  assert.deepEqual(database.weights.map(one => [one.p_complete, one.p_rows]), [[true, [{ ref: "10026", waybill: "AWB26", orderRef: "#1026", chargedGrams: 1500, enteredGrams: 500, extra: 138, raisedAt: "2026-12-27T04:30:00.000Z" }]]]);
  assert.deepEqual([database.wallets[0].p_balance, database.wallets[0].p_observed_at], [212.4, now.toISOString()]);
  assert.deepEqual([row().last_read_at, row().last_error, row().last_read_summary], [now.toISOString(), null, { shipments: 1248, latestStatus: "IN TRANSIT", parcels: { upTo: now.toISOString() } }]);
  clean(database.calls.filter(call => call.body)); clean(database.tables, ["000111222333", "Spoke"]);
  assert.ok(shiprocket.asked.includes("/orders?updated_from=2026-12-03&updated_to=2027-01-02&page=1&per_page=200&sort=ASC&sort_by=id"), "the first time: as far back as Shiprocket allows");
  // Again straight away: the same rows, from the day before the last read, and no order asked about twice.
  const before = JSON.stringify(database.tables.courier_parcels), many = shiprocket.asked.length; assert.equal((await read())!.asked, 0);
  assert.equal(JSON.stringify(database.tables.courier_parcels), before); assert.ok(shiprocket.asked.slice(many).some(one => one.startsWith("/orders?updated_from=2026-12-31")));
});

test("empty means not known: never not paid, never free", () => {
  const paidOut = (over: Row) => { const [one] = pick.orderMoney(order(10029, { status_code: 7, ...over }), now); return [one.payoutState, one.payoutAt, one.payoutReference]; };
  assert.deepEqual(paidOut({ remittance_date: "", remittance_status: "", remittance_utr: "" }), [undefined, undefined, undefined]); assert.deepEqual(paidOut({ remittance_status: "Something new", remittance_date: "2026-12-28" }), [undefined, undefined, undefined], "a word nobody has seen is not guessed");
  for (const word of ["Unknown", "Not applicable", "Not available", "Processed", "No dues"]) assert.deepEqual(paidOut({ remittance_status: word, remittance_date: "" }), [undefined, undefined, undefined], word + " does not say the money is owed");
  for (const word of ["Pending", "Under process", "Processing", "Not remitted", "Not yet paid", "Payment due", "On hold", "unpaid"]) assert.deepEqual(paidOut({ remittance_status: word, remittance_date: "2027-01-05" }), ["due", undefined, undefined], word);
  assert.deepEqual(paidOut({ remittance_status: "Remitted", remittance_date: "28 Dec 2026" }), ["paid", "2026-12-27T18:30:00.000Z", undefined]); assert.deepEqual(paidOut({ cod_recieved_hover_text: "Payment received successfully on 28 Dec 2026" }), ["paid", "2026-12-27T18:30:00.000Z", undefined]);
  assert.deepEqual(paidOut({ payment_method: "prepaid", cod: 0, remittance_utr: "UTRMADEUP1" }), [undefined, undefined, undefined], "a prepaid parcel has no payout");
  const [one] = pick.orderMoney(order(10029, { awb_data: { charged_weight: "", charges: { freight_charges: "0.00", cod_charges: "", charged_weight_amount: "" } } }), now); assert.deepEqual([one.freight, one.cashFee, one.returnFreight, one.chargedGrams, "state" in one, "failureReason" in one], [undefined, undefined, undefined, undefined, false, false]);
  const [back] = pick.orderParcels(order(10061, { is_return: 1, status_code: 26, status: "RETURN DELIVERED", delivered_date: "2026-12-29 12:00:00", awb_data: { charges: { freight_charges: "60" } } }), now); assert.deepEqual([back.state, back.returnedAt, back.deliveredAt, back.cashOnDelivery, back.freight, back.returnFreight], ["returned", "2026-12-29T06:30:00.000Z", undefined, undefined, undefined, 60]);
  const split = pick.orderParcels(order(10070, { shipments: [{ id: 9, awb: "AWBSECOND", weight: 1 }, { id: 8, awb: "AWBFIRST", weight: 2 }] }), now); assert.deepEqual(split.map(part => [part.ref, part.waybill, part.enteredGrams, part.collect]), [["10070", "AWBFIRST", 2000, undefined], ["10070/9", "AWBSECOND", 1000, undefined]]);
  assert.deepEqual(pick.orderParcels({ ...order(1), id: "" }, now), []); assert.equal(pick.orderParcels(order(10071, { updated_at: "2031-01-01 10:00:00" }), now)[0].stateAt, undefined, "a day to come cannot be when it happened");
});

test("a list that gives no reason leaves the reason that is held, and one part failing leaves the rest", async () => {
  start(); shiprocket.orders = [order(10038, { status: "UNDELIVERED", status_code: 36 })]; shiprocket.status = { "/ndr/all": 500, "/account": 403 };
  database.tables.courier_parcels = [{ business_id: business, provider: "shiprocket", provider_account_id: account, parcel_ref: "10038", state: "failed", state_at: "2026-12-30T05:35:00.000Z", failure_reason: "Refused at the door" }];
  const problem = await fails(read); assert.equal(problem.code, "not_allowed"); clean(problem.message);
  assert.deepEqual([parcel("10038").state, parcel("10038").failure_reason, parcel("10038").state_at], ["failed", "Refused at the door", "2026-12-30T10:40:00.000Z"]); assert.equal(database.weights.length, 1);
  assert.deepEqual([row().last_error, row().last_read_at, row().last_read_summary.parcels], [problem.message, now.toISOString(), { upTo: now.toISOString() }], "the parcels were read, and the page says what was not");
  // No Orders ticked for the API user: failed deliveries still arrive, and the page says what to tick.
  start(); shiprocket.status = { "/orders": 403 }; shiprocket.failed = { pending: [{ id: 10037, awb_code: "AWB37", attempts: 1, reason: "Refused at the door", ndr_raised_at: "2026-12-30 11:05:00", status_code: 36, status: "UNDELIVERED", channel_order_id: "#1037", ...BUYER }] };
  const denied = await fails(read); assert.equal(denied.code, "orders_not_allowed"); assert.match(row().last_error, /allow Orders under Modules to Access/); assert.deepEqual([parcel("10037").state, parcel("10037").failure_reason, parcel("10037").tries, row().last_read_at], ["failed", "Refused at the door", 1, null], "the time of the last read is the parcels' own"); clean(database.tables);
  // A store that cannot save stops the read, and nothing claims it was read.
  start(); shiprocket.orders = [order(10042)]; database.broken.add("record_courier_parcels"); assert.equal((await fails(read)).code, "storage_error"); assert.deepEqual([row().last_read_at, row().last_read_summary.parcels.upTo], [null, undefined]);
});

test("a read stopped half way goes on where it stopped", async () => {
  start(); shiprocket.pageSize = 2; shiprocket.orders = [1, 2, 3, 4, 5].map(n => order(10000 + n)); let pages = 0;
  const stopping = (async (url: any, init: any) => { if (String(url).includes("/orders?")) { pages += 1; if (pages === 2) return Response.json({}, { status: 429 }); } return http(url, init); }) as typeof fetch;
  assert.equal((await fails(() => readForAgents(business, { http: stopping, now: () => now }))).code, "rate_limited"); assert.equal(database.tables.courier_parcels.length, 2); assert.deepEqual(row().last_read_summary.parcels, { left: { began: now.toISOString(), from: "2026-12-03", page: 2 } }); assert.equal(row().last_read_at, null);
  shiprocket.asked = []; assert.equal((await read())!.finished, true); assert.equal(database.tables.courier_parcels.length, 5); assert.ok(!shiprocket.asked.some(one => one.startsWith("/orders?") && one.includes("page=1&"))); assert.deepEqual(row().last_read_summary.parcels, { upTo: now.toISOString() });
  // No time left at all: nothing is claimed.
  start(); shiprocket.orders = [order(10042)]; assert.deepEqual(await read(0), { ok: true, parcels: 0, asked: 0, finished: false }); assert.equal(row().last_read_summary.parcels.upTo, undefined); assert.equal(row().last_read_at, null, "nor does the time of the last read move"); assert.equal(database.weights[0].p_complete, false, "half a list removes nothing");
});

test("the time of the last read moves only when every changed order was read, and to when that was begun", async () => {
  const earlier = "2026-12-30T05:00:00Z", later = new Date(now.getTime() + 2 * hour), many = () => { start({ last_read_at: earlier, last_read_summary: { parcels: { upTo: earlier } } }); shiprocket.pageSize = 2; shiprocket.orders = [1, 2, 3, 4, 5].map(n => order(10000 + n)); };
  // Time runs out after the first page: no error, and no claim.
  many(); const real = Date.now; let pages = 0; const slow = (async (url: any, init: any) => { if (String(url).includes("/orders?")) pages += 1; return http(url, init); }) as typeof fetch;
  Date.now = () => pages ? real() + hour : real();
  try { assert.equal((await readForAgents(business, { http: slow, now: () => now, until: real() + 60_000 }))!.finished, false); } finally { Date.now = real; }
  assert.deepEqual([row().last_read_at, row().last_read_summary.parcels.upTo, row().last_error], [earlier, earlier, null]);
  // The rest two hours later: what the first page said is as old as when it was asked.
  assert.equal((await readForAgents(business, { http, now: () => later }))!.finished, true); assert.equal(row().last_read_at, now.toISOString());
  for (const refusal of [401, 403, 429, 500]) { many(); shiprocket.status = { "/orders": refusal }; await fails(read); assert.equal(row().last_read_at, earlier, "refused with " + refusal); }
  // More pages than Shiprocket gives: the next read starts from here, but not every change was seen.
  many(); shiprocket.pageSize = 1; shiprocket.orders = Array.from({ length: provider.LAST_PAGE + 1 }, (_, n) => order(40000 + n)); assert.equal((await read())!.finished, true); assert.deepEqual([row().last_read_at, row().last_read_summary.parcels.upTo], [earlier, now.toISOString()]);
});

test("only so many orders are asked about one by one", async () => {
  start(); shiprocket.orders = Array.from({ length: 130 }, (_, i) => order(20000 + i, { status: "DELIVERED", status_code: 7 })); for (const one of shiprocket.orders) shiprocket.single[one.id] = { ...one, shipments: one.shipments[0], remittance_utr: "" }; delete shiprocket.single[20003];
  const singles = () => shiprocket.asked.filter(one => one.startsWith("/orders/show/")); assert.equal(ONE_ORDER_LIMIT, 100); assert.equal((await read())!.asked, 100); assert.equal(singles().length, 100); assert.ok(database.asked.flatMap(one => one.p_refs).includes("20003"), "one Shiprocket does not know has had its turn");
  shiprocket.asked = []; assert.equal((await read())!.asked, 30, "the others next time"); assert.equal(parcel("20000").payout_state, undefined, "still not known");
  start(); shiprocket.orders = [order(20001, { status_code: 7 }), order(20002, { status_code: 7 })]; shiprocket.status = { "/orders/show": 500 }; await fails(read); assert.deepEqual([database.asked.length, parcel("20001").state], [0, "delivered"], "a question that failed is asked again");
});

test("nothing is read while nothing is on", async () => {
  for (const [released, switches] of [["", {}], [otherBusiness, { "failed-deliveries": { on: true } }], [`${business}:can-go-today`, { "can-go-today": { on: true } }]] as [string, Record<string, { on: boolean }>][]) { start({}, released, switches); database.calls = []; assert.equal(await read(), null); assert.deepEqual([database.calls.length, shiprocket.asked.length], [0, 0], "released: " + released); }
  start({}, business, { "failed-deliveries": { on: false }, "orders-need-you": { on: true } }); assert.equal(await read(), null); assert.equal(shiprocket.asked.length, 0); assert.ok(!database.calls.some(call => call.table === "courier_parcels"));
  // The button then does what it did before: one question, and the same words kept.
  await provider.readNow(business, http); assert.deepEqual(shiprocket.asked, ["/shipments?page=1&per_page=1"]); assert.deepEqual(row().last_read_summary, { shipments: 1248, latestStatus: "IN TRANSIT" });
  start({}, ""); assert.equal(await news.readingOf(business, true), undefined); assert.equal(database.calls.length, 0); assert.equal((await provider.status(business, userId) as any).connection.needsSignIn, false); assert.ok(!("keptSignedIn" in (await provider.status(business) as any).connection));
});

test("the timer: off asks nothing, only the secret is answered, and a shop that must sign in is left alone", async () => {
  const call = async (authorization?: string) => timer.GET(new Request("https://app.threadflo.in/api/integrations/couriers/timer", { headers: authorization ? { authorization } : {} }));
  delete process.env.CRON_SECRET; start(); for (const guess of [undefined, "Bearer ", "Bearer undefined"]) assert.equal((await call(guess)).status, 401);
  process.env.CRON_SECRET = "a-made-up-secret"; assert.equal((await call("Bearer wrong")).status, 401); start({}, " "); const off = await call("Bearer a-made-up-secret"); assert.deepEqual([off.status, await off.json(), database.calls.length], [200, { read: 0, failed: 0, left: 0 }, 0]);
  const due = (until = Date.now() + 60_000) => readDue(until, http);
  start(); shiprocket.orders = [order(10042)]; database.tables.provider_connections.push(connection({ business_id: otherBusiness })); assert.deepEqual(await due(), { read: 1, failed: 0, left: 0 }); assert.equal(database.saved.length, 1);
  start({ updated_at: new Date().toISOString() }); assert.deepEqual([await due(), shiprocket.asked.length], [{ read: 0, failed: 0, left: 0 }, 0], "just read"); start(); assert.deepEqual(await due(0), { read: 0, failed: 0, left: 1 });
  start({ access_expires_at: "2026-12-01T00:00:00Z" }); assert.deepEqual([await due(), shiprocket.asked.length, row().last_error], [{ read: 0, failed: 0, left: 0 }, 0, null]); start(); shiprocket.status = { "/shipments": 429 }; assert.deepEqual(await due(), { read: 0, failed: 1, left: 0 }); assert.match(row().last_error, /limiting requests/);
  const { crons } = JSON.parse((await import("node:fs")).readFileSync(new URL("../vercel.json", import.meta.url), "utf8")); assert.ok(crons.some((one: { path: string }) => one.path === "/api/integrations/couriers/timer"));
});

test("Keep Threadflo signed in: only ever with the tick, sealed, and gone when it should be", async () => {
  const connect = (keep?: unknown) => provider.connect({ email, password, keep, businessId: business, userId }, http), never = (what: unknown) => assert.ok(!JSON.stringify(what ?? null).includes(password));
  for (const [released, keep] of [[business, undefined], [business, false], [business, "true"], ["", true]] as const) { start({}, released); await connect(keep); assert.equal(row().refresh_ciphertext, null, `released ${Boolean(released)}, ticked ${keep}`); never(database.calls); }
  // Not ticked, and the sign-in has ended: as today, nothing is tried.
  for (const refused of [false, true]) { start(refused ? {} : { access_expires_at: "2026-12-01T00:00:00Z" }); if (refused) shiprocket.good.clear(); assert.equal((await fails(read)).code, "reauthorise"); assert.equal(shiprocket.logins, 0); assert.equal((await provider.status(business) as any).connection.needsSignIn, true); }
  start(); assert.deepEqual(await connect(true), { ok: true }); assert.match(row().refresh_ciphertext, /^v1:/); assert.equal(open(row().refresh_ciphertext), password); never(database.calls); never(row());
  const shown = await provider.status(business, userId); never(shown); assert.ok(!JSON.stringify(shown).includes("v1:")); assert.deepEqual([(shown as any).connection.keptSignedIn, (shown as any).connection.needsSignIn], [true, false]);
  // Ended, or refused early, with many questions waiting: one new sign-in, and the read goes on.
  for (const early of [false, true]) { shiprocket.good.clear(); shiprocket.logins = 0; if (!early) row().access_expires_at = "2026-12-01T00:00:00Z"; shiprocket.orders = Array.from({ length: 9 }, (_, i) => order(30000 + i, { status_code: 7 })); assert.equal((await provider.status(business) as any).connection.needsSignIn, false); assert.equal((await summaryFor(business, "shiprocket", true)).state, "connected"); await read(); assert.equal(shiprocket.logins, 1); assert.ok(Date.parse(row().access_expires_at) > Date.now()); assert.equal(row().last_error, null); }
  { shiprocket.logins = 0; let gone = false; database.asked = []; const midway = (async (url: any, init: any) => { if (String(url).includes("/orders/show/") && !gone) { gone = true; shiprocket.good.clear(); } return http(url, init); }) as typeof fetch; await readForAgents(business, { http: midway, now: () => now }); assert.equal(shiprocket.logins, 1, "four questions refused at once sign in once"); }
  // The password was changed at Shiprocket: it is deleted, tried once only, and the owner is asked.
  shiprocket.good.clear(); shiprocket.password = "another"; shiprocket.logins = 0; const refused = await fails(read); assert.equal(refused.code, "reauthorise"); never(refused.message); never(row()); assert.deepEqual([row().refresh_ciphertext, shiprocket.logins, (await provider.status(business) as any).connection.needsSignIn], [null, 1, true]); await fails(read); assert.equal(shiprocket.logins, 1);
  // It signs in to another company: that is not this shop's account.
  start(); await connect(true); shiprocket.good.clear(); shiprocket.company = "7654321"; assert.equal((await fails(read)).code, "reauthorise"); assert.equal(row().refresh_ciphertext, null);
  // Shiprocket being down is no reason to lose it.
  start(); await connect(true); shiprocket.good.clear(); shiprocket.status = { "/auth/login": 500 }; await fails(read); assert.equal(open(row().refresh_ciphertext), password);
  start(); await connect(true); await provider.forgetPassword(business); assert.equal(row().refresh_ciphertext, null); assert.ok(row().access_ciphertext, "the sign-in itself lasts until it ends"); start(); await connect(true); await connect(false); assert.equal(row().refresh_ciphertext, null, "signing in again without the tick deletes it");
});

const pushed = (over: Row = {}): Row => ({ awb: "AWB10038", courier_name: "Xpress", current_status: "UNDELIVERED", current_status_id: 36, shipment_status: "UNDELIVERED", shipment_status_id: 21, current_timestamp: "31 12 2026 11:06:00", order_id: "#1038", sr_order_id: 10038, awb_assigned_date: "2026-12-27 09:00:00", etd: "2027-01-03 00:00:00", undelivered_reason: "Customer not available 9000012345", delivery_attempt_count: 2, is_return: 0, delivered_date: "", charge_info: JSON.stringify(BUYER), pod_status: "https://example.test/Meena.jpg", ...BUYER,
  scans: [{ date: "2026-12-27 15:00:00", "sr-status": 42, activity: "Picked", location: "Sampleville" }, { date: "2026-12-31 11:05:00", "sr-status": "21", activity: "Meena not home", location: "Sampleville" }, { date: "2026-12-31 11:05:30", "sr-status": "NA" }], date: "2026-12-31 11:05:00", ...over });
const send = async (body: unknown, token: string | null, id = newsId) => { const answer = await push.POST(new Request(`https://app.threadflo.in/api/parcel-news/${id}`, { method: "POST", headers: token === null ? {} : { "x-api-key": token }, body: typeof body === "string" ? body : JSON.stringify(body) }), { params: Promise.resolve({ id }) }); return [answer.status, await answer.text()] as const; };

test("parcel news: taken with the token, and every refusal is the same", async () => {
  start(); const { address, token } = await news.makeNewsToken(business); assert.equal(address, `https://app.threadflo.in/api/parcel-news/${newsId}`); assert.ok(!/shiprocket|kartrocket|localhost|sr|kr/i.test(address)); assert.match(token, /^[0-9a-f]{64}$/); assert.ok(!JSON.stringify(database.tables).includes(token) && !JSON.stringify(database.calls).includes(token), "only a hash is stored");
  assert.ok(!JSON.stringify(await news.readingOf(business, true)).includes(token)); assert.deepEqual((await news.readingOf(business, true))!.news!.lastNewsAt, null);
  const no = [404, '{"error":"Not found"}'] as const;
  for (const [body, key, id] of [[pushed(), null], [pushed(), ""], [pushed(), "wrong"], [pushed(), token.slice(1)], [pushed(), token, "0f0e0d0c-1111-4222-8333-abcdefabcdee"], [pushed(), token, "not-an-id"], ["{", "wrong"]] as [unknown, string | null, string?][]) assert.deepEqual(await send(body, key, id), no);
  database.switches = { "failed-deliveries": { on: false } }; assert.deepEqual(await send(pushed(), token), no, "nothing on"); process.env.THREADFLO_CONNECTION_AGENTS = ""; database.calls = []; assert.deepEqual(await send(pushed(), token), no); assert.equal(database.calls.length, 0, "off asks the database nothing"); assert.equal(database.saved.length, 0);
  process.env.THREADFLO_CONNECTION_AGENTS = business; database.switches = { "failed-deliveries": { on: true } }; const yes = [200, '{"ok":true}'] as const;
  // Shiprocket's own test when the address is saved, and bodies with nothing in them: answered, and nothing stored.
  for (const body of [{ awb: "123456", shipment_status_id: 7 }, pushed({ awb: "123456" }), {}, [], "not json", "null", "x".repeat(300_000)]) assert.deepEqual(await send(body, token), yes); assert.equal(database.saved.length, 0); assert.equal(database.tables.courier_news_addresses[0].last_news_at, null);
  assert.deepEqual(await send(pushed(), token), yes); assert.deepEqual(database.saved, [{ ref: "10038", waybill: "AWB10038", courier: "Xpress", orderRef: "#1038", state: "failed", stateWords: "UNDELIVERED", stateAt: "2026-12-31T05:35:00.000Z", bookedAt: "2026-12-27T03:30:00.000Z", pickedUpAt: "2026-12-27T09:30:00.000Z", lastScanAt: "2026-12-31T05:35:30.000Z", tries: 2, failureReason: "Customer not available", source: "push" }]);
  clean(database.tables); clean(database.calls); assert.ok(database.tables.courier_news_addresses[0].last_news_at); assert.ok((await news.readingOf(business, true))!.news!.lastNewsAt);
  // Twice, and late: the same parcel, and it does not go backwards.
  await send(pushed(), token); await send(pushed({ shipment_status: "IN TRANSIT", shipment_status_id: 18, date: "2026-12-29 10:00:00", scans: null, undelivered_reason: "" }), token); assert.deepEqual([database.tables.courier_parcels.length, parcel("10038").state, parcel("10038").failure_reason], [1, "failed", "Customer not available"]);
  // Booked again with a new waybill: the old one being cancelled is not the parcel being cancelled.
  database.saved = []; await send(pushed({ awb: "AWBOLD", shipment_status_id: 8, date: "", scans: null }), token); assert.equal(database.saved.length, 0); await send(pushed({ awb: "AWBNEW", shipment_status_id: 1, scans: [] }), token); assert.deepEqual([database.saved[0].ref, database.saved[0].waybill], ["10038", "AWBNEW"]);
  database.tables.courier_parcels.push({ business_id: business, provider: "shiprocket", provider_account_id: account, parcel_ref: "10038/9", waybill: "AWBPART", state: "moving" }); database.saved = []; await send(pushed({ awb: "AWBPART" }), token); assert.equal(database.saved[0].ref, "10038/9", "a second parcel of the order is its own");
  const again = await news.makeNewsToken(business); assert.equal(again.address, address); assert.deepEqual(await send(pushed(), token), no, "the old token is over"); assert.deepEqual(await send(pushed(), again.token), yes);
  database.broken.add("record_courier_parcels"); assert.deepEqual(await send(pushed(), again.token), [503, '{"error":"Not done"}']);
  start({}, business, { "failed-deliveries": { on: false } }); assert.equal((await fails(() => news.makeNewsToken(business))).code, "nothing_on"); assert.deepEqual(await news.readingOf(business, false), { on: false, news: null });
});

test("what a push says of each part of a parcel's way", () => {
  const at = (over: Row) => pick.pushedParcel(pushed(over), now)!.news;
  const delivered = at({ shipment_status_id: 7, shipment_status: "DELIVERED", delivered_date: "2026-12-31 13:00:00", date: "2026-12-31 13:00:00", undelivered_reason: "Customer not available" }); assert.deepEqual([delivered.state, delivered.deliveredAt, delivered.failureReason, delivered.returnedAt], ["delivered", "2026-12-31T07:30:00.000Z", undefined, undefined]);
  const turned = at({ shipment_status_id: 9, scans: [{ date: "2026-12-30 10:00:00", "sr-status": 9 }], date: "2026-12-30 10:00:00" }); assert.deepEqual([turned.state, turned.returnStartedAt, turned.failureReason], ["returning", "2026-12-30T04:30:00.000Z", "Customer not available"]);
  const back = at({ shipment_status_id: 10, scans: [], date: "", current_timestamp: "31 12 2026 15:00:00" }); assert.deepEqual([back.state, back.returnedAt, back.stateAt], ["returned", "2026-12-31T09:30:00.000Z", "2026-12-31T09:30:00.000Z"]);
  const own = at({ is_return: 1, shipment_status_id: 7, delivered_date: "2026-12-31 13:00:00" }); assert.deepEqual([own.state, own.returnedAt, own.deliveredAt, own.pickedUpAt], ["returned", "2026-12-31T07:30:00.000Z", undefined, undefined]);
  assert.equal(at({ delivery_attempt_count: 0 }).tries, undefined); assert.equal(pick.pushedParcel(pushed({ sr_order_id: "" }), now), null); assert.equal(pick.pushedParcel(pushed({ awb: "" }), now), null);
});

test("news and the timer pass the sign-in wall, and nothing beside them does", async () => {
  const through = async (path: string, method = "GET") => (await middleware(new NextRequest(`https://app.threadflo.in${path}`, { method, headers: { host: "app.threadflo.in" } }))).headers.get("x-middleware-next") === "1";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = ""; // no sign-in service here: everything else is refused
  assert.equal(await through(`/api/parcel-news/${newsId}`, "POST"), true); assert.equal(await through("/api/integrations/couriers/timer"), true);
  for (const [path, method] of [[`/api/parcel-news/${newsId}`, "GET"], [`/api/parcel-news/${newsId}/more`, "POST"], ["/api/parcel-news/x", "POST"], ["/api/integrations/shiprocket/news", "POST"], ["/api/integrations/couriers/timer/x", "GET"]]) assert.equal(await through(path, method), false, path);
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon";
});

test("disconnecting takes everything with it", async () => {
  start(); await provider.connect({ email, password, keep: true, businessId: business, userId }, http); shiprocket.orders = [order(10042)]; await read(); await news.makeNewsToken(business); database.calls = [];
  assert.deepEqual(await provider.disconnect(business, http), { revokedAtProvider: true }); assert.ok(database.calls.some(call => call.table === "forget_courier" && call.body.p_provider === "shiprocket")); assert.deepEqual([database.tables.provider_connections, database.tables.courier_parcels, database.tables.courier_news_addresses], [[], [], []]);
  start(); database.broken.add("forget_courier"); assert.equal((await fails(() => provider.disconnect(business, http))).code, "storage_error"); assert.equal(database.tables.provider_connections.length, 1, "still connected, and says so");
  start({}, ""); database.calls = []; await provider.disconnect(business, http); assert.deepEqual(database.calls.map(call => `${call.method} ${call.table}`), ["GET provider_connections", "DELETE provider_connections"], "as before while nothing is released");
});
