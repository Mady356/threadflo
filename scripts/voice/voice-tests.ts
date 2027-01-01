import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeIndianInvoicePayload } from "../../lib/invoice-ocr";
import { canListen, joined, listen, spokenLanguage, takeVoiceHandoff, voiceHandoffKey } from "../../lib/voice/listen";
import { voiceOn } from "../../lib/voice/release";
import { checked, heardSchema, instructionsFor, purchaseReading, summary, understand, type Heard } from "../../lib/voice/understand";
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

test("a spoken purchase reads like a scanned bill to Purchase Entry", () => {
  const reading = purchaseReading(checked(answer(), WORDS, "2027-01-01"), WORDS, "11111111-1111-4111-8111-111111111111");
  assert.ok(reading.confidence < 0.85, "everything heard must show as to be checked");
  const bill = normalizeIndianInvoicePayload(reading as unknown as Record<string, unknown>);
  assert.equal(bill.supplier_name, "Sharma Textiles");
  assert.deepEqual(bill.line_items.map((l) => [l.raw_description, l.quantity, l.rate]), [["Cotton kurta", 20, 450], ["Dupatta", 10, null]]);
  assert.equal(bill.gstin_supplier, null); assert.equal(bill.total ?? null, null);
});

test("a spoken purchase is handed over once, and only to its own draft", () => {
  const id = "11111111-1111-4111-8111-111111111111", store = storage();
  const reading = purchaseReading(checked(answer(), WORDS, "2027-01-01"), WORDS, id);
  store.setItem(voiceHandoffKey(id), JSON.stringify(reading));
  assert.equal(takeVoiceHandoff(store, "22222222-2222-4222-8222-222222222222"), null);
  assert.equal((takeVoiceHandoff(store, id) as { supplier_name: string }).supplier_name, "Sharma Textiles");
  assert.equal(takeVoiceHandoff(store, id), null);
  store.setItem(voiceHandoffKey(id), JSON.stringify({ ...reading, document_reference: "voice:other" })); assert.equal(takeVoiceHandoff(store, id), null);
  store.setItem(voiceHandoffKey(id), "{broken"); assert.equal(takeVoiceHandoff(store, id), null);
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

// A spoken purchase with no bill photo: only the owner or a manager may receive it.
import { voiceNeedsCheck } from "../../lib/voice/purchase-rule";
import type { VoucherDocument } from "../../lib/threadflo/voucher-config";

test("a spoken purchase needs a bill photo or an owner's check before stock is received", () => {
  const spoken = (h: Record<string, string | boolean> = {}, sourceUrl?: string) => ({ id: "d", form: "pe", h: { purchase_voice_entry: true, ...h }, lines: [], conf: {}, history: [], sourceUrl }) as unknown as VoucherDocument;
  for (const role of ["purchase", "inventory", "sales", "", null, undefined]) assert.equal(voiceNeedsCheck(spoken(), role), true, String(role));
  for (const role of ["owner", "admin", "manager"]) assert.equal(voiceNeedsCheck(spoken(), role), false, role);
  assert.equal(voiceNeedsCheck(spoken({}, "https://example.invalid/bill.jpg"), "purchase"), false, "a bill photo is enough");
  assert.equal(voiceNeedsCheck(spoken({ capture_pages: JSON.stringify([{ page: 1 }]) }), "purchase"), false);
  assert.equal(voiceNeedsCheck(spoken({ capture_pages: "[]" }), "purchase"), true, "an empty page list is not a bill");
  assert.equal(voiceNeedsCheck(spoken({ purchase_voice_entry: false }), "purchase"), false, "typed purchases keep today's rule");
});
