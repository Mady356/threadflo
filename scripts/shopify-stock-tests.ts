/** Stock differences: which counts are worth a person's time, and what the screen says. Pure, made-up items. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { buildReview, bulkConfirmItems } from "../lib/integrations/shopify/variant-review";
import type { OnlineShop } from "../lib/threadflo/online-orders";
import { compareStock, countsLine, differenceLabel, restLine, stockDifference, stockIntro, stockNotice, type StockPair } from "../lib/threadflo/stock-differences";

const now = new Date("2026-12-24T11:00:00Z"); // 4:30 pm in India
const pair = (threadflo: number | null, shopify: number | null, waiting = 0, name = "Trail Cap · Olive", item = name): StockPair => ({ item, name, threadflo, shopify, waiting });
const says = (...counts: [number, number, number?]) => { const found = stockDifference(pair(counts[0], counts[1], counts[2])); return found ? [countsLine(found), differenceLabel(found)] : null; };

test("the approved wording, for the approved example", () => {
  assert.deepEqual(says(8, 10), ["Threadflo 8 · Shopify 10", "2 more online"]);
  assert.deepEqual(says(6, 5), ["Threadflo 6 · Shopify 5", "1 fewer online"]);
  assert.deepEqual(says(0, 3), ["Threadflo 0 · Shopify 3", "Can oversell"]);
  assert.equal(stockIntro({ stores: 1, shopifyCounts: false }), "Threadflo counts stock. Check these items, then correct whichever side is wrong.");
  assert.equal(restLine({ agree: 42, unmatched: 12, noStock: 0, notCounted: 0 }), "42 matched items agree. 12 Shopify items are not matched, so they are not compared.");
});

test("a piece waiting to be sent is not a difference, whether or not its sale is recorded", () => {
  assert.equal(says(8, 7, 1), null, "ordered online, sale not recorded yet"); assert.equal(says(7, 7, 1), null, "ordered online, sale already recorded");
  assert.equal(says(8, 7, 2), null, "two ordered, one of them recorded"); assert.equal(says(1, 0, 1), null, "the only piece, promised"); assert.equal(says(0, 0, 1), null);
  assert.deepEqual(says(8, 5, 1), ["Threadflo 8 · Shopify 5 · 1 to send", "2 fewer online"], "one of the three is explained");
  assert.deepEqual(says(8, 10, 1), ["Threadflo 8 · Shopify 10 · 1 to send", "2 more online"]);
  assert.deepEqual(says(7, 6), ["Threadflo 7 · Shopify 6", "1 fewer online"], "sent, and the sale never recorded");
});

test("an item a shopper could buy and not get is always shown", () => {
  assert.deepEqual(says(1, 1, 1), ["Threadflo 1 · Shopify 1 · 1 to send", "Can oversell"], "the only piece here is promised and Shopify still sells it");
  assert.equal(says(0, 1, 4)![1], "Can oversell"); assert.equal(says(0, 0), null); assert.equal(says(0, -1, 1), null, "both one short");
  assert.deepEqual(says(5, -1), ["Threadflo 5 · Shopify -1", "6 fewer online"]);
});

test("nothing looks compared that was not, and the costly ones come first", () => {
  const { differences, agree, noStock, notCounted } = compareStock([pair(6, 5, 0, "B"), pair(8, 10, 0, "C"), pair(3, 3, 0, "D"), pair(null, 3, 0, "E"), pair(4, null, 0, "F"), pair(null, null, 0, "G"), pair(0, 3, 0, "H"), pair(5, 6, 0, "A")]);
  assert.deepEqual(differences.map(row => row.name), ["H", "C", "A", "B"]); assert.deepEqual([agree, noStock, notCounted], [1, 2, 1], "no stock ever recorded is not nought");
  assert.equal(restLine({ agree: 1, unmatched: 0, noStock: 0, notCounted: 0 }), "1 matched item agrees."); assert.equal(restLine({ agree: 0, unmatched: 0, noStock: 0, notCounted: 0 }), "");
  assert.equal(restLine({ agree: 0, unmatched: 1, noStock: 0, notCounted: 0 }), "1 Shopify item is not matched, so it is not compared.");
  assert.equal(restLine({ agree: 2, unmatched: 12, noStock: 7, notCounted: 3 }), "2 matched items agree. Not compared: 12 not matched, 7 with no stock in Threadflo yet and 3 Shopify does not count.");
  assert.equal(restLine({ agree: 0, unmatched: 0, noStock: 7, notCounted: 0 }), "Not compared: 7 with no stock in Threadflo yet.");
  assert.match(stockIntro({ stores: 3, shopifyCounts: true }), /^Shopify counts stock, all your stores together\./);
});

test("old, partial and failed updates say so", () => {
  const shop = (over: Partial<OnlineShop> = {}): OnlineShop => ({ state: "ready", updatedAt: "2026-12-24T10:40:00Z", failed: false, signedOut: false, complete: true, canUpdate: true, canMatch: true, ...over });
  assert.equal(stockNotice(shop(), now), null); assert.equal(stockNotice(shop({ state: "never", updatedAt: null }), now), null);
  assert.deepEqual(stockNotice(shop({ failed: true }), now), { title: "Couldn’t update from Shopify", text: "Shopify’s counts are from today, 4:10 pm. They may have changed." });
  assert.equal(stockNotice(shop({ complete: false }), now)?.title, "Some products are still missing");
  assert.deepEqual(stockNotice(shop({ updatedAt: "2026-12-23T05:00:00Z" }), now), { title: "Check for new counts", text: "Shopify’s counts are from yesterday, 10:30 am. Anything sold online since then is missing." });
});

test("a large shop is matched while the owner waits", () => {
  const colours = ["Olive", "Rust", "Slate", "Sand", "Navy"], design = (i: number) => "Design " + Math.floor(i / 5);
  const observations = Array.from({ length: 5000 }, (_, i) => ({ id: "v" + i, productId: "p", inventoryItemId: "i" + i, productTitle: design(i), options: { colour: colours[i % 5] }, sku: "S" + i, fingerprint: "f", observedAt: "", deletedAt: null, changedAt: "" }));
  const catalogue = Array.from({ length: 3000 }, (_, i) => ({ id: "t" + i, designId: design(i), design: design(i), colour: colours[i % 5], size: null, sku: "S" + i, archived: false }));
  const mappings = Array.from({ length: 1000 }, (_, i) => ({ variant: "v" + i, decision: "confirmed" as const, product: "t" + i, fingerprint: "f", revision: 1, decidedAt: "" }));
  const started = Date.now(), { counts } = buildReview("shop", { observations, catalogue, mappings, events: [] });
  assert.deepEqual([counts.confirmed, counts.ready, counts.mismatch], [1000, 2000, 2000]);
  assert.ok(Date.now() - started < 5000, "it took over 20 seconds when every item was compared with every other");
});

test("a SKU alone never makes a match sure, and never beats a colour or size that differs", () => {
  const item = (id: string, design: string, colour: string | null, size: string | null, sku: string | null) => ({ id, designId: "d-" + design, design, colour, size, sku, archived: false });
  const shopItem = (id: string, productTitle: string, options: Record<string, string>, sku: string | null) => ({ id, productId: "p", inventoryItemId: "i", productTitle, options, sku, fingerprint: "f", observedAt: "", deletedAt: null, changedAt: "" });
  const judge = (theirs: [string, Record<string, string>, string | null], ours: ReturnType<typeof item>[]) => { const review = buildReview("shop", { observations: [shopItem("v", ...theirs)], catalogue: ours, mappings: [], events: [] }), [found] = review.items; return [found.section, found.suggestion, found.reasons[0], bulkConfirmItems(review).length]; };
  const kurta = [item("maroon", "Anarkali Kurta", "Maroon", "M", "AK-01")];
  assert.deepEqual(judge(["Anarkali Kurta", { colour: "Maroon", size: "M" }, "AK-01"], kurta), ["ready", "maroon", "options_and_sku_agree", 1]);
  assert.deepEqual(judge(["Anarkali Kurta", { colour: "Red", size: "L" }, "AK-01"], kurta), ["mismatch", null, "sku_and_options_disagree", 0], "the SKU was typed on the wrong product");
  assert.deepEqual(judge(["Anarkali Kurta", { colour: "Maroon", size: "L" }, "AK-01"], kurta), ["mismatch", null, "sku_and_options_disagree", 0]);
  assert.deepEqual(judge(["Festive Kurta", { colour: "Maroon", size: "M" }, "AK-01"], kurta), ["check", "maroon", "only_the_sku_matches", 0], "another name: a person looks");
  assert.deepEqual(judge(["Anarkali Kurta", {}, "AK-02"], [...kurta, item("red", "Anarkali Kurta", "Red", "M", "AK-02")]), ["check", "red", "only_the_sku_matches", 0], "the shop names no colour");
  assert.deepEqual(judge(["Anarkali Kurta", { colour: "Maroon", size: "M" }, null], kurta), ["check", "maroon", "design_and_options_match", 0]);
});
