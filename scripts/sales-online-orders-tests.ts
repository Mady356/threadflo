/** Online orders in Sales: what a stored Shopify order says on each screen. Pure, made-up orders. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { dayTime, lineDetail, onlineNotice, onlineOrder, orderGid, orderMoney, orderNote, orderNumber, rowDetail, shortDetail, shortLines, statusLine, updatedTime, type OnlineShop, type StoredLine, type StoredOrder } from "../lib/threadflo/online-orders";

const now = new Date("2026-12-24T11:00:00Z"); // 4:30 pm in India
const line = (over: Partial<StoredLine> = {}): StoredLine => ({ id: "l1", title: "Trail Cap", option: "Olive", sku: "CAP-7", variant: "v1", quantity: 1, toSend: 1, total: "749.00", ...over });
const row = (over: Partial<StoredOrder> = {}): StoredOrder => ({ external_order_id: "gid://shopify/Order/5501042", order_name: "#1042", placed_at: "2026-12-24T08:45:00Z", cancelled_at: null, gone_at: null, is_test: false, financial_status: "PENDING",
  fulfilment_status: "UNFULFILLED", currency: "INR", total: "1498.00", outstanding: "1498.00", payment_methods: ["Cash on Delivery (COD)"], lines: [line(), line({ id: "l2", title: "Ridge Cap", option: "Sand", variant: "v2" })], lines_complete: true, ...over });
const known = (item: string | null, onSale = true) => ({ item, onSale }), items = new Map([["v1", known("item-1")], ["v2", known(null)]]), both = new Map([["v1", known("item-1")], ["v2", known("item-2")]]), has = (pieces: number, unsure = 0) => ({ pieces, unsure }), stock = new Map([["item-1", has(8)], ["item-2", has(0)]]);
const show = (over: Partial<StoredOrder> = {}, matched = both, here = stock) => onlineOrder(row(over), matched, here, now);

test("the approved wording, for the approved example", () => {
  const order = show({}, items);
  assert.equal(rowDetail(order, now), "Today, 2:15 pm · 2 items · 1 not matched");
  assert.equal(shortDetail(order), "2 items · Cash on delivery");
  assert.equal(statusLine(order), "To send · Cash on delivery");
  assert.deepEqual(order.lines.map(lineDetail), ["1 pc · 8 in stock", "1 pc · Not matched"]);
  assert.equal(order.lines[0].name, "Trail Cap · Olive");
  assert.equal(orderMoney(order.total, order.currency), "₹1,498");
  const paid = show({ placed_at: "2026-12-24T06:10:00Z", financial_status: "PAID", outstanding: "0", payment_methods: ["shopify_payments"], lines: [line()] });
  assert.equal(rowDetail(paid, now), "Today, 11:40 am · 1 item · Paid");
  assert.equal(rowDetail(show({ placed_at: "2026-12-23T12:00:00Z", lines: [line({ quantity: 2, toSend: 2 }), line({ id: "l2", variant: "v2" })] }), now), "Yesterday · 3 items · 1 out of stock");
});

test("stock counts every piece the order needs, and only what is left to send", () => {
  const two = [line({ quantity: 5, toSend: 5 }), line({ id: "l2", quantity: 4, toSend: 4 })];
  assert.equal(shortLines(show({ lines: two })).length, 2, "nine pieces of an item with eight in stock");
  assert.equal(shortLines(show({ lines: [line({ quantity: 9, toSend: 1 })] })).length, 0, "eight were sent already");
  assert.equal(lineDetail(show({ lines: [line({ quantity: 9, toSend: 1 })] }).lines[0]), "9 pcs · 8 sent · 8 in stock");
  assert.equal(show({ lines: [line(), line({ id: "gone", quantity: 0, toSend: 0 })] }).lines.length, 1, "a line removed in Shopify");
  assert.equal(lineDetail(show({ lines: [line({ variant: "v2" })] }).lines[0]), "1 pc · Out of stock");
  const uncounted = onlineOrder(row({ lines: [line()] }), both, new Map());
  assert.deepEqual([lineDetail(uncounted.lines[0]), shortLines(uncounted).length, orderNote(uncounted)], ["1 pc · No stock recorded", 0, "Cash on delivery"], "no piece of it was ever recorded: that is not out of stock");
  assert.equal(onlineOrder(row({ lines: [line({ variant: null })] }), both, stock).lines[0].item, null);
  // Three pieces nobody wrote a size on: perhaps this size, so it is neither in stock nor out of it.
  const unsized = (here: ReturnType<typeof has>) => { const order = show({ lines: [line({ quantity: 2, toSend: 2 })] }, both, new Map([["item-1", here]])); return [lineDetail(order.lines[0]), orderNote(order)]; };
  assert.deepEqual(unsized(has(0, 3)), ["2 pcs · Size or colour not recorded", "Cash on delivery"]); assert.deepEqual(unsized(has(1, 3)), ["2 pcs · 1 in stock", "Cash on delivery"]);
  assert.deepEqual(unsized(has(1, 0)), ["2 pcs · 1 in stock", "1 out of stock"]); assert.deepEqual(unsized(has(0, 1)), ["2 pcs · Size or colour not recorded", "1 out of stock"], "even counting it, there are too few");
});

test("an order never looks simpler than it is", () => {
  const large = show({ lines_complete: false, lines: [line()] });
  assert.equal(orderNote(large), "more items in Shopify"); assert.match(shortDetail(large), /^1 item or more/);
  assert.equal(statusLine(show({ fulfilment_status: "PARTIALLY_FULFILLED" })), "Partly sent · Cash on delivery");
  for (const [status, word] of [["ON_HOLD", "to_send"], ["IN_PROGRESS", "to_send"], ["SOMETHING_NEW", "to_send"], ["FULFILLED", "sent"], ["RESTOCKED", "restocked"]] as const) assert.equal(show({ fulfilment_status: status }).status, word);
  for (const [status, words] of [["ON_HOLD", "On hold"], ["SCHEDULED", "Scheduled"], ["IN_PROGRESS", "Being sent"], ["PENDING_FULFILLMENT", "Being sent"]]) { const order = show({ fulfilment_status: status }); assert.deepEqual([orderNote(order), statusLine(order), shortDetail(order)], [words, words + " · Cash on delivery", "2 items · " + words], "staff must not pack it yet"); }
  const cancelled = show({ cancelled_at: "2026-12-24T09:00:00Z" });
  assert.equal(cancelled.cashOnDelivery, false, "nothing is collected on a cancelled order"); assert.equal(orderNote(cancelled), "Cancelled");
  assert.equal(show({ financial_status: "PAID", outstanding: "0" }).payment, "Paid", "cash on delivery that was collected");
  assert.equal(show({ financial_status: "NEW_STATE", payment_methods: [] }).payment, "Payment not known");
  for (const name of ["cash_on_delivery", "Cash On Delivery", "COD", "shiprocket_cod", "GoKwik-COD", "Pay on delivery"]) assert.equal(show({ payment_methods: [name] }).payment, "Cash on delivery", name);
  for (const name of ["razorpay", "shopify_payments", "Barcode Pay", "Codex"]) assert.equal(show({ payment_methods: [name] }).payment, "Payment pending", name);
  assert.match(rowDetail(show({ is_test: true }), now), /Test order$/);
  assert.equal(orderMoney(12.5, "USD"), "$12.50");
});

test("an order Shopify can no longer speak for says so, and one with nothing left is not asked for", () => {
  const old = show({ placed_at: "2026-10-20T08:45:00Z" }), fresh = show({ placed_at: "2026-10-26T08:45:00Z" });
  assert.deepEqual([old.tooOld, orderNote(old), statusLine(old), shortDetail(old), fresh.tooOld], [true, "Check in Shopify", "Check in Shopify · Cash on delivery", "2 items · Check in Shopify", false]);
  assert.equal(show({ placed_at: "2026-10-20T08:45:00Z", fulfilment_status: "FULFILLED" }).tooOld, false, "it was seen to be sent");
  const gone = show({ gone_at: "2026-12-24T09:00:00Z" }); assert.deepEqual([gone.status, orderNote(gone), gone.cashOnDelivery], ["removed", "Removed in Shopify", false]);
  const empty = show({ financial_status: "REFUNDED", outstanding: "0", lines: [line({ quantity: 0, toSend: 0 })] }); assert.deepEqual([empty.status, orderNote(empty), statusLine(empty)], ["nothing", "Nothing to send", "Nothing to send · Refunded"]);
  assert.equal(show({ lines: [line({ toSend: 0 })], lines_complete: false }).status, "to_send", "the rest of a long order is not known");
});

test("only what can be matched is asked to be", () => {
  const order = show({ lines: [line(), line({ id: "fee", title: "Stitching charges", option: null, variant: null }), line({ id: "old", variant: "v3" }), line({ id: "gone", variant: "v4" }), line({ id: "new", variant: "v5" })] }, new Map([["v1", known("item-1")], ["v3", known(null, false)], ["v5", known(null)]]));
  assert.deepEqual(order.lines.map(l => [l.matchable, lineDetail(l)]), [[false, "1 pc · 8 in stock"], [false, "1 pc · Not matched"], [false, "1 pc · Not matched"], [false, "1 pc · Not matched"], [true, "1 pc · Not matched"]]);
  assert.equal(orderNote(order), "1 not matched", "not the fee, the product taken off sale or the one Shopify no longer has");
});

test("times are India's, and old or partial orders say so", () => {
  assert.equal(dayTime("2026-12-23T18:29:00Z", now), "Yesterday, 11:59 pm"); assert.equal(dayTime("2026-12-23T18:31:00Z", now), "Today, 12:01 am");
  assert.equal(dayTime("2026-12-20T08:45:00Z", now, false), "20 Dec"); assert.equal(dayTime("2025-12-20T08:45:00Z", now, false), "20 Dec 2025");
  assert.equal(updatedTime("2026-12-24T10:40:00Z", now), "4:10 pm");
  const shop = (over: Partial<OnlineShop> = {}): OnlineShop => ({ state: "ready", updatedAt: "2026-12-24T10:40:00Z", failed: false, signedOut: false, complete: true, canUpdate: true, canMatch: true, ...over });
  assert.equal(onlineNotice(shop(), now), null);
  assert.deepEqual(onlineNotice(shop({ failed: true }), now), { title: "Couldn’t update from Shopify", text: "These orders are from today, 4:10 pm. New ones may be missing." });
  assert.equal(onlineNotice(shop({ complete: false }), now)?.title, "Some orders are still missing");
  assert.equal(onlineNotice(shop({ updatedAt: "2026-12-24T09:40:00Z" }), now)?.title, "Check for new orders");
  assert.equal(onlineNotice(shop({ state: "never", updatedAt: null }), now), null);
});

test("only Shopify's own order numbers become addresses", () => {
  assert.equal(orderNumber("gid://shopify/Order/5501042"), "5501042"); assert.equal(orderGid("5501042"), "gid://shopify/Order/5501042");
  for (const bad of ["", "../x", "1 or 1", "gid://shopify/Order/1", "1".repeat(21)]) assert.equal(orderGid(bad), null);
});
