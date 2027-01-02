import assert from "node:assert/strict";
import { test } from "node:test";
import { canListen, joined, listen, spokenLanguage } from "../../lib/voice/listen";
import { voiceOn } from "../../lib/voice/release";
import { checked, heardSchema, instructionsFor, summary, understand, type Heard } from "../../lib/voice/understand";
import { validateSchema } from "../../lib/vision/contracts";

const WORDS = "Sharma Textiles se bees cotton kurta aaye hain saade char sau ke, aur das dupatta";
const answer = (): Heard => ({ party_name: "Sharma Textiles", reference: null, date: null, not_understood: null, items: [
  { description: "Cotton kurta", quantity: 20, unit: "pcs", rate: 450, quote: "bees cotton kurta aaye hain saade char sau ke", unclear: false },
  { description: "Dupatta", quantity: 10, unit: null, rate: null, quote: "das dupatta", unclear: false },
] });
const storage = () => { const kept = new Map<string, string>(); return { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) }; };

test("the switch is off unless it says on", () => { assert.equal(voiceOn(undefined), false); assert.equal(voiceOn(""), false); assert.equal(voiceOn("1"), false); assert.equal(voiceOn(" ON "), true); });

test("what was said is kept, and a rate that was not said stays empty", () => {
  const heard = checked(answer(), WORDS, "2027-01-01");
  assert.deepEqual(heard.items.map((i) => [i.description, i.quantity, i.rate, i.unclear]), [["Cotton kurta", 20, 450, false], ["Dupatta", 10, null, false]]);
  assert.equal(summary(heard), "Sharma Textiles · 2 items");
});

test("an item whose quote was never said loses its numbers and is flagged", () => {
  const made = answer(); made.items.push({ description: "Silk saree", quantity: 5, unit: "pcs", rate: 9000, quote: "paanch silk saree nau hazaar", unclear: false });
  const item = checked(made, WORDS, "2027-01-01").items[2];
  assert.deepEqual([item.quantity, item.rate, item.unclear, item.quote], [null, null, true, ""]);
});

test("a quote still matches when spacing, case and punctuation differ", () => {
  const made = answer(); made.items[1].quote = "Das, dupatta.";
  assert.equal(checked(made, WORDS, "2027-01-01").items[1].quantity, 10);
});

test("zero, negative and missing quantities are flagged, and a future or malformed date is dropped", () => {
  const made = answer(); made.items[0].quantity = 0; made.items[1].quantity = -3; made.date = "2027-02-01";
  const heard = checked(made, WORDS, "2027-01-01");
  assert.deepEqual(heard.items.map((i) => [i.quantity, i.unclear]), [[null, true], [null, true]]); assert.equal(heard.date, null);
  made.date = "yesterday"; assert.equal(checked(made, WORDS, "2027-01-01").date, null);
  made.date = "2026-12-31"; assert.equal(checked(made, WORDS, "2027-01-01").date, "2026-12-31");
});

test("an item with no description is left out", () => { const made = answer(); made.items[0].description = "  "; assert.equal(checked(made, WORDS, "2027-01-01").items.length, 1); });

test("the model is asked with the words as data, and its answer is checked", async () => {
  let asked: { instructions: string; text: string; photos: string[] } | null = null;
  const heard = await understand(async (question) => { asked = question; validateSchema(answer(), question.schema); return answer(); }, { form: "pe", words: `  ${WORDS}  `, today: "2027-01-01" });
  assert.ok(asked!.text.endsWith(WORDS)); assert.deepEqual(asked!.photos, []); assert.match(asked!.instructions, /supplier/); assert.match(asked!.instructions, /2027-01-01/);
  assert.equal(heard.items.length, 2); validateSchema(answer(), heardSchema);
  assert.match(instructionsFor("ji", "2027-01-01"), /karigar/); assert.match(instructionsFor("si", "2027-01-01"), /customer/);
});

test("listening joins settled words, reports problems in plain words, and stops once", () => {
  assert.equal(joined(" bees kurta ", " aaye "), "bees kurta aaye"); assert.equal(canListen({}), false); assert.equal(spokenLanguage(["en-US"]), "hi-IN"); assert.equal(spokenLanguage(["en-IN", "gu-IN"]), "gu-IN"); assert.equal(spokenLanguage([]), "hi-IN");
  let made: any = null; const seen: string[] = [], stops: string[] = [];
  class Fake { lang = ""; continuous = false; interimResults = false; onresult: any = null; onerror: any = null; onend: any = null; constructor() { made = this; } start() {} stop() { this.onend?.(); } abort() {} }
  const stop = listen("en-IN", { words: (settled, changing) => seen.push(`${settled}|${changing}`), stop: (why) => stops.push(why) }, { webkitSpeechRecognition: Fake });
  assert.equal(made.lang, "en-IN"); assert.equal(made.interimResults, true);
  made.onresult({ resultIndex: 0, results: [{ isFinal: false, 0: { transcript: "twenty" } }] });
  made.onresult({ resultIndex: 0, results: [{ isFinal: true, 0: { transcript: "twenty kurta" } }, { isFinal: false, 0: { transcript: "at four" } }] });
  assert.deepEqual(seen, ["|twenty", "twenty kurta|at four"]);
  made.onerror({ error: "not-allowed" }); made.onend(); stop();
  assert.equal(stops.length, 1); assert.match(stops[0], /microphone is blocked/);
  const none: string[] = []; listen("hi-IN", { words: () => undefined, stop: (why) => none.push(why) }, {}); assert.match(none[0], /not available/);
});

// The heard list: Sales and Production never add from speech alone; a person taps the matching stock.
import { findCandidates, heardRows, quantityFor, searchPlan, searchWords } from "../../lib/voice/heard-list";

test("searching for what was heard leaves out counts and units, and widens only when nothing is found", async () => {
  assert.deepEqual(searchWords("2 Red cotton kurta pieces"), ["cotton", "kurta", "red"]);
  assert.deepEqual(searchPlan("red cotton kurta"), ["red cotton kurta", "cotton kurta", "cotton"]);
  assert.deepEqual(searchPlan("kurta"), ["kurta"]);
  const asked: string[] = [];
  const result = await findCandidates("red cotton kurta", async (query) => { asked.push(query); return query === "cotton kurta" ? Array.from({ length: 9 }, (_, i) => ({ id: String(i), name: "Kurta", detail: "", value: i })) : []; });
  assert.deepEqual(asked, ["red cotton kurta", "cotton kurta"]); assert.equal(result.query, "cotton kurta"); assert.equal(result.found.length, 6);
  assert.deepEqual((await findCandidates("silk saree", async () => [])).found, []);
});

test("a tap adds what was said, one when no count was heard, and never more than is there", () => {
  const rows = heardRows(checked(answer(), WORDS, "2027-01-01").items);
  assert.deepEqual(rows.map((r) => [r.key, r.description, r.quantity]), [["heard-0", "Cotton kurta", 20], ["heard-1", "Dupatta", 10]]);
  assert.equal(quantityFor(rows[0], 50), 20); assert.equal(quantityFor(rows[0], 8), 8); assert.equal(quantityFor({ quantity: null }, 8), 1); assert.equal(quantityFor({ quantity: 3 }, 0), 1);
});

// Speaking into the open purchase form: typed beats spoken, voice may correct itself, removed rows stay removed.
import { fillPurchase, fillSummary, markVoiceSeen, voiceHeard, voiceSet } from "../../lib/voice/live-fill";
import type { VoucherDocument } from "../../lib/threadflo/voucher-config";

const blank = (h: Record<string, string> = {}) => ({ id: "d", form: "pe", h: { date: "2027-01-01", ...h }, lines: [], conf: {}, history: [] }) as unknown as VoucherDocument;
let made = 0;
const options = (suppliers: { id: string; name: string }[] = []) => ({ suppliers, line: (item: Heard["items"][number]) => ({ id: `line-${++made}`, pid: "", code: "", name: item.description, qty: item.quantity ?? 0, rate: item.rate ?? 0, unit: item.unit || "pcs", ocrUnresolved: item.quantity === null || item.rate === null || item.unclear }) });
const said = (change: (heard: Heard) => void = () => undefined) => { const heard = checked(answer(), WORDS, "2027-01-01"); change(heard); return heard; };

test("what is said fills the empty form, shows as heard, and a missing rate is flagged", () => {
  const doc = blank(), did = fillPurchase(doc, said((h) => { h.reference = "214"; }), options());
  assert.deepEqual(did, { fields: 2, added: 2, changed: 0, removed: 0 }); assert.equal(fillSummary(did), "2 details filled · 2 items added");
  assert.deepEqual([doc.h.supplier_name, doc.h.bill_no, doc.h.date, doc.h.purchase_supplier_state], ["Sharma Textiles", "214", "2027-01-01", "new"]);
  assert.deepEqual(doc.lines.map((l) => [l.name, l.qty, l.rate, Boolean(l.ocrUnresolved)]), [["Cotton kurta", 20, 450, false], ["Dupatta", 10, 0, true]]);
  assert.equal(voiceHeard(doc, "bill_no"), true); markVoiceSeen(doc, "bill_no"); assert.equal(voiceHeard(doc, "bill_no"), false); assert.equal(voiceHeard(doc, "date"), false);
});

test("saying the same thing again changes nothing, and a correction changes only what voice wrote", () => {
  const doc = blank(); fillPurchase(doc, said(), options());
  assert.deepEqual(fillPurchase(doc, said(), options()), { fields: 0, added: 0, changed: 0, removed: 0 });
  const did = fillPurchase(doc, said((h) => { h.items[0].quantity = 15; h.items[1].rate = 120; }), options());
  assert.deepEqual(did, { fields: 0, added: 0, changed: 2, removed: 0 });
  assert.deepEqual(doc.lines.map((l) => [l.qty, l.rate, Boolean(l.ocrUnresolved)]), [[15, 450, false], [10, 120, false]]); assert.equal(doc.lines.length, 2);
});

test("typed beats spoken: a field or row changed by hand is left alone", () => {
  const doc = blank({ bill_no: "TYPED-9" }); fillPurchase(doc, said((h) => { h.reference = "214"; }), options());
  assert.equal(doc.h.bill_no, "TYPED-9", "a number typed before speaking stays");
  doc.h.supplier_name = "Sharma Textiles Pvt Ltd"; doc.lines[1].rate = 125;
  fillPurchase(doc, said((h) => { h.party_name = "Verma Fabrics"; h.items[1].rate = 120; h.items[0].quantity = 15; }), options());
  assert.equal(doc.h.supplier_name, "Sharma Textiles Pvt Ltd"); assert.equal(doc.lines[1].rate, 125); assert.equal(doc.lines[0].qty, 15, "the untouched row still follows the voice");
});

test("a supplier chosen from the list is not replaced, and one saved match is offered, not chosen", () => {
  const chosen = blank({ party: "11111111-1111-4111-8111-111111111111", supplier_name: "Saved Supplier" }); fillPurchase(chosen, said(), options());
  assert.equal(chosen.h.supplier_name, "Saved Supplier");
  const doc = blank(); fillPurchase(doc, said(), options([{ id: "s1", name: "Sharma Textiles" }]));
  assert.deepEqual([doc.h.party || "", doc.h.purchase_supplier_state, doc.h.purchase_supplier_candidate], ["", "uncertain", "s1"]);
});

test("a row the person removed stays removed, and an item taken back by voice goes away if untouched", () => {
  const doc = blank(); fillPurchase(doc, said(), options()); doc.lines.splice(1, 1);
  fillPurchase(doc, said(), options()); assert.deepEqual(doc.lines.map((l) => l.name), ["Cotton kurta"]);
  const other = blank(); fillPurchase(other, said(), options());
  const did = fillPurchase(other, said((h) => { h.items.pop(); }), options());
  assert.equal(did.removed, 1); assert.deepEqual(other.lines.map((l) => l.name), ["Cotton kurta"]); assert.equal(Object.keys(voiceSet(other).lines).length, 1);
  const kept = blank(); fillPurchase(kept, said(), options()); kept.lines[1].qty = 12;
  fillPurchase(kept, said((h) => { h.items.pop(); }), options()); assert.equal(kept.lines.length, 2, "a row edited by hand is not taken away");
  assert.deepEqual(voiceSet({ h: { voice_set: "{broken" } } as never).lines, {});
});
