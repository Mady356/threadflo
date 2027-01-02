/** Agents on a shop's connections: the list itself, Threadflo's own switch, and the words for an order. Pure; no database, no network. */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { AGENTS, CONNECTIONS, SLOTS, agentInfo, agentsOf, isAgentKey, settingsOf, URGENT, urgency } from "../lib/connection-agents/registry";
import { releasedAgents } from "../lib/connection-agents/release";
import { apart, bankMoney, count, daysBetween, money, shopMoney, shortDay, viewHref } from "../lib/connection-agents/lines";
import { needsCount, needsSummary, oneReasonEach, parcelSteps } from "../lib/server/connection-agents/agents/orders-need-you";
import type { Need } from "../lib/server/connection-agents/module";
import type { Parcel } from "../lib/server/connection-agents/parcels";

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`, shop = uuid(1), other = uuid(2);

test("the list is the 27 agreed, each with its own key, a home and words to show", () => {
  assert.equal(AGENTS.length, 28, "18 has two parts");
  assert.deepEqual([...new Set(AGENTS.map(a => a.number))], Array.from({ length: 27 }, (_, i) => i + 1));
  assert.equal(new Set(AGENTS.map(a => a.key)).size, AGENTS.length);
  for (const a of AGENTS) {
    assert.match(a.key, /^[a-z][a-z-]{2,40}$/, a.key);
    assert.ok(a.homes.length && a.homes.every(home => CONNECTIONS.includes(home)), a.key + " has a home");
    assert.ok(a.slots.every(slot => SLOTS.includes(slot)), a.key + " speaks only on known screens");
    assert.ok(a.name.length <= 30 && a.example.title && a.where && /\.$/.test(a.reads) && /\.$/.test(a.never), a.key + " has its words");
    assert.ok(a.slots.length || a.mainView || a.key === "inside-shopify", a.key + " shows somewhere");
    for (const one of a.settings ?? []) assert.ok(Number.isInteger(one.start) && one.min <= one.start && one.start <= one.max, a.key + "." + one.key);
    // No agent has a name on a screen: the word never reaches one.
    assert.doesNotMatch([a.name, a.where, a.reads, a.never, a.example.title, a.example.detail].join(" "), /\bagents?\b/i, a.key);
    assert.doesNotMatch(a.where, /^(Its|On|In|Under)\b/, a.key + ": where it shows ends the sentence \u201cIt shows on \u2026\u201d");
  }
  assert.equal(agentInfo("failed-deliveries")?.number, 10);
  assert.equal(agentInfo("constructor"), null);
  assert.deepEqual(agentsOf("delhivery").map(a => a.key), ["failed-deliveries", "parcels-not-moving", "came-back", "follow-parcels", "payout-file", "weight-claim"]);
});

test("the ones about money are for an owner or admin only", () => {
  assert.deepEqual(AGENTS.filter(a => a.ownerOnly).map(a => a.number), [13, 14, 16, 18, 18, 20, 21, 24, 25, 26, 27]);
});

test("Threadflo's own switch is off unless a business is named exactly", () => {
  const all = AGENTS.length;
  assert.equal(releasedAgents(shop, undefined).size, 0);
  assert.equal(releasedAgents(shop, "").size, 0);
  for (const wrong of ["all", "*", "true", "1", shop.slice(0, 35), shop + "x", `${shop}:`, `${shop}:nonsense`, `${shop}:failed-deliveries:extra`, other])
    assert.equal(releasedAgents(shop, wrong).size, 0, wrong);
  assert.equal(releasedAgents(shop, shop).size, all);
  assert.equal(releasedAgents(shop, ` ${shop.toUpperCase()} , ${other}:cash-owed`).size, all);
  assert.deepEqual([...releasedAgents(shop, `${shop}:failed-deliveries+cash-owed+made-up`)], ["failed-deliveries", "cash-owed"]);
  assert.deepEqual([...releasedAgents(other, `${shop},${other}:cash-owed`)], ["cash-owed"]);
  assert.equal(releasedAgents("not-an-id", "not-an-id").size, 0);
});

test("a shop's own numbers are used only when they are whole and in range", () => {
  const info = agentInfo("parcels-not-moving")!;
  assert.deepEqual(settingsOf(info, null), { pickupDays: 2, scanDays: 3 });
  assert.deepEqual(settingsOf(info, { pickupDays: 4, scanDays: 99 }), { pickupDays: 4, scanDays: 3 });
  assert.deepEqual(settingsOf(info, { pickupDays: "3", scanDays: 2.5, other: 7 }), { pickupDays: 3, scanDays: 3 });
  assert.deepEqual(settingsOf(agentInfo("listing-check")!, { anything: 1 }), {});
});

test("money, days and counts are written the way the screens write them", () => {
  assert.deepEqual([money(1498), money(96.5), money(0), money(-0.3), money(123456.7)], ["₹1,498", "₹97", "₹0", "₹0", "₹1,23,457"], "whole rupees");
  assert.deepEqual([bankMoney(18412), bankMoney(96.5), bankMoney(0.1 + 0.2), bankMoney(-998.28)], ["₹18,412.00", "₹96.50", "₹0.30", "-₹998.28"], "a sum that has to match a bank statement, every one alike");
  assert.deepEqual([shopMoney(1498.5, "INR"), shopMoney(24.5, "USD")], ["₹1,499", "$24.50"]);
  assert.deepEqual([apart(8840, 9240), apart(749, 748.6)], [["₹8,840", "₹9,240"], ["₹749.00", "₹748.60"]], "two amounts said to differ never look the same");
  const now = new Date("2027-01-01T06:00:00Z");
  assert.equal(shortDay("2026-12-28T20:00:00Z", now), "29 Dec 2026", "India's day, and the year when it is not this one");
  assert.equal(shortDay("2027-01-01T01:00:00Z", now), "1 Jan");
  assert.equal(daysBetween("2026-12-21T17:00:00Z", now), 11);
  assert.equal(daysBetween("2026-12-31T18:29:00Z", new Date("2026-12-31T18:31:00Z")), 1, "a minute either side of India's midnight is a day apart");
  assert.deepEqual([count(1, "day"), count(2, "day"), count(1, "delivery", "deliveries"), count(1200, "parcel")], ["1 day", "2 days", "1 delivery", "1,200 parcels"]);
  assert.equal(viewHref("cash-owed", "list", { order: "1042" }), "/more/integrations/tells/view?agent=cash-owed&view=list&order=1042");
});

const need = (order: string | null, one: string, many: string, rank: number): Need => ({ order, title: "#" + order, text: one, what: [one, many], rank });
test("what needs a person is counted once for each order, with its most urgent reason", () => {
  const needs = [need("1", "failed delivery", "failed deliveries", 10), need("2", "failed delivery", "failed deliveries", 10), need("3", "parcel came back", "parcels came back", 12),
    need("4", "late payout", "late payouts", 13), need("5", "refund not sent", "refunds not sent", 22), need("1", "late payout", "late payouts", 13)];
  assert.equal(needsCount(needs), 5, "order 1 is spoken of twice and counted once");
  assert.equal(needsSummary(needs), "2 failed deliveries · 1 parcel came back · 2 others", "order 1's late payout is not a second reason, and the kinds add up to five");
  assert.deepEqual(oneReasonEach([...needs].reverse()).map(one => one.order + " " + one.text).sort(), ["1 failed delivery", "2 failed delivery", "3 parcel came back", "4 late payout", "5 refund not sent"], "whatever order they come in");
  assert.equal(needsSummary(needs.slice(0, 3)), "2 failed deliveries · 1 parcel came back");
  assert.equal(needsSummary([need(null, "questioned payment", "questioned payments", 21)]), "1 questioned payment");
  assert.equal(needsCount([need(null, "a", "a", 1), need(null, "a", "a", 1)]), 2, "things that are not about an order are each counted");
  assert.equal(needsSummary([]), "");
});

const parcel = (over: Partial<Parcel>): Parcel => ({ provider: "shiprocket", parcel_ref: "p1", waybill: "123", courier: "Delhivery", order_ref: "#1029", cash_on_delivery: true, collect: 1498, state: "delivered", state_words: "Delivered", state_at: null,
  booked_at: "2026-12-19T05:00:00Z", picked_up_at: "2026-12-20T05:00:00Z", delivered_at: "2026-12-21T08:00:00Z", return_started_at: null, returned_at: null, last_scan_at: null, tries: 1, failure_reason: null, risk: null, charged_grams: null, entered_grams: null,
  freight: null, cash_fee: null, return_freight: null, payout_state: "due", payout_at: null, payout_reference: null, payout_amount: null, source: "read", observed_at: "2026-12-21T09:00:00Z", ...over });
test("where an order is, in the courier's own terms and no more", () => {
  const now = new Date("2027-01-01T06:00:00Z");
  assert.deepEqual(parcelSteps(parcel({}), 1498, now), [["Sent", "20 Dec 2026 · Delhivery, through Shiprocket"], ["Delivered", "21 Dec 2026"], ["Cash on delivery", "₹1,498 not paid out · 11 days"]]);
  assert.deepEqual(parcelSteps(parcel({ payout_state: "paid", payout_at: "2026-12-28T05:00:00Z" }), 1498, now).at(-1), ["Cash on delivery", "Paid out 28 Dec 2026"]);
  assert.deepEqual(parcelSteps(parcel({ cash_on_delivery: false }), 0, now).length, 2, "a paid order has no cash to wait for");
  assert.deepEqual(parcelSteps(parcel({ state: "failed", failure_reason: "Customer not available", delivered_at: null }), 1498, now).at(-1), ["Delivery", "Could not be delivered · Customer not available"]);
  assert.deepEqual(parcelSteps(parcel({ state: "returned", returned_at: "2026-12-28T05:00:00Z", delivered_at: null }), 1498, now).at(-1), ["Came back", "28 Dec 2026, says the courier"]);
  assert.deepEqual(parcelSteps(parcel({ state: "lost", delivered_at: null }), 1498, now).at(-1), ["Parcel", "Marked lost by the courier"]);
  assert.deepEqual(parcelSteps(parcel({ state: "booked", picked_up_at: null, delivered_at: null, courier: null }), 1498, now), [["Booked", "19 Dec 2026 · Shiprocket"], ["Now", "Waiting to be picked up"]], "booked is not sent");
  assert.deepEqual(parcelSteps(parcel({ state: "unknown", booked_at: null, picked_up_at: null, delivered_at: null }), 1498, now), [], "nothing known, nothing said");
  // Where another line of the page gives the reason or the day, only the state. Payouts are for an owner or admin.
  const at = (over: Partial<Parcel>, around: object) => parcelSteps(parcel({ delivered_at: null, ...over }), 1498, now, around).slice(1);
  assert.deepEqual(at({ state: "failed", failure_reason: "Customer not available" }, { short: true }), [["Delivery", "Could not be delivered"]]);
  assert.deepEqual(at({ state: "returned", returned_at: "2026-12-28T05:00:00Z" }, { short: true }), [["Now", "Came back"]]);
  assert.deepEqual(at({ state: "lost" }, { short: true }), [["Now", "Lost"]]);
  assert.deepEqual(at({ state: "booked" }, { silent: true }), []);
  assert.deepEqual(at({ delivered_at: "2026-12-21T08:00:00Z" }, { money: false }), [["Delivered", "21 Dec 2026"]]);
});

test("one list says what is most urgent, and it holds the seven that need a person", () => {
  assert.deepEqual([...URGENT], ["failed-deliveries", "questioned-payments", "parcels-not-moving", "came-back", "refunds-not-sent", "cash-owed", "sale-not-recorded"]);
  assert.ok(URGENT.every(isAgentKey)); assert.deepEqual([urgency("failed-deliveries"), urgency("sale-not-recorded"), urgency("wallet-low")], [0, 6, 7]);
});
test("no customer is called she, her, he or his, in any word a shop reads", () => {
  const folder = "lib/server/connection-agents/agents/", words = [...AGENTS.map(one => JSON.stringify(one)), ...readdirSync(folder).map(name => readFileSync(folder + name, "utf8"))];
  for (const text of words) assert.doesNotMatch(text, /\b(?:she|her|hers|he|him|his)\b/i);
});

test("a page an agent has of its own carries the name of its switch", () => {
  for (const one of AGENTS.filter(one => (one.mainView && !one.page) || one.key === "supplier-bills"))
    assert.ok([": ", " = "].some(is => readFileSync(`lib/server/connection-agents/agents/${one.key}.ts`, "utf8").includes(`title${is}"${one.name}"`)), one.key + " is called " + one.name);
});

test("a row that only opens a list or a page does not say \"See\": the arrow does", () => {
  const folder = "lib/server/connection-agents/agents/";
  for (const name of readdirSync(folder)) assert.doesNotMatch(readFileSync(folder + name, "utf8"), /value: "See"/, name);
  assert.deepEqual(AGENTS.filter(one => one.example.value === "See").map(one => one.key), [], "nor does an example");
  assert.deepEqual(AGENTS.map(one => one.example.value).filter(value => /^[A-Z][a-z]+( in)?$/.test(value)).sort(), ["Answer", "Check", "Check in", "Look", "Record"], "words that say what happens stay");
});
