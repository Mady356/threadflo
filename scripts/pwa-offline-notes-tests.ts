/** Offline notes storage rules. No browser, network or database. */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  MAX_NOTES, NOTE_LIMITS, OFFLINE_BUSINESS_KEY, OFFLINE_NOTES_KEY, normalizeNote, notesForBusiness, parseNotes, removeNote,
} from "../lib/pwa-offline-notes";

const note = (overrides: Record<string, unknown> = {}) => ({
  id: "n1", createdAt: "2026-12-21T05:00:00.000Z", kind: "sale", item: "Kurta", quantity: "2", amount: "1800",
  party: "Walk-in", note: "", business: "biz-a", ...overrides,
});

// Malformed storage never throws and never yields a note.
assert.deepEqual(parseNotes(null), []);
assert.deepEqual(parseNotes("not json"), []);
assert.deepEqual(parseNotes("{}"), []);
assert.deepEqual(parseNotes(JSON.stringify([null, 3, "x", {}])), []);
console.log("PASS malformed storage is ignored");

// A note needs an id, a valid timestamp and either an item or a note.
assert.equal(normalizeNote(note({ id: "" })), null);
assert.equal(normalizeNote(note({ createdAt: "yesterday" })), null);
assert.equal(normalizeNote(note({ item: "", note: "" })), null);
assert.equal(normalizeNote(note({ item: "", note: "Paid by UPI" }))?.note, "Paid by UPI");
console.log("PASS incomplete notes are rejected");

// Unknown kinds fall back to "other"; text is trimmed and capped; extra fields are dropped.
const odd = normalizeNote(note({ kind: "refund", item: `  ${"x".repeat(NOTE_LIMITS.item + 50)}  `, posted: true, stock: -2 }));
assert.equal(odd?.kind, "other");
assert.equal(odd?.item.length, NOTE_LIMITS.item);
assert.deepEqual(Object.keys(odd ?? {}).sort(), ["amount", "business", "createdAt", "id", "item", "kind", "note", "party", "quantity"]);
assert.equal(normalizeNote(note({ business: "  " }))?.business, null);
console.log("PASS fields are normalised and capped");

// Duplicates by id are dropped; only the newest MAX_NOTES are kept.
const many = Array.from({ length: MAX_NOTES + 25 }, (_, i) => note({ id: `n${i}`, createdAt: new Date(Date.UTC(2026, 11, 1) + i * 60_000).toISOString() }));
const parsed = parseNotes(JSON.stringify([...many, many[MAX_NOTES + 24]]));
assert.equal(parsed.length, MAX_NOTES);
assert.equal(parsed[0].id, "n25");
console.log("PASS duplicates dropped and list capped");

// A business sees its own notes and unassigned ones, never another business's; nobody signed in sees none.
const typed = (...raw: Record<string, unknown>[]) => parseNotes(JSON.stringify(raw));
const mixed = typed(note({ id: "a", business: "biz-a" }), note({ id: "b", business: "biz-b" }), note({ id: "u", business: null }));
assert.equal(mixed.length, 3);
assert.deepEqual(notesForBusiness(mixed, "biz-a").map(n => n.id).sort(), ["a", "u"]);
assert.deepEqual(notesForBusiness(mixed, "biz-b").map(n => n.id).sort(), ["b", "u"]);
assert.deepEqual(notesForBusiness(mixed, null), []);
assert.deepEqual(notesForBusiness(mixed, undefined), []);
console.log("PASS notes are scoped to the signed-in business");

// Notes come back oldest first, and removing one leaves the rest untouched.
const ordered = notesForBusiness(typed(note({ id: "late", createdAt: "2026-12-21T09:00:00Z" }), note({ id: "early", createdAt: "2026-12-21T08:00:00Z" })), "biz-a");
assert.deepEqual(ordered.map(n => n.id), ["early", "late"]);
assert.deepEqual(removeNote(mixed, "b").map(n => n.id), ["a", "u"]);
console.log("PASS ordering and removal");

async function files() {
  // The offline page writes the same format: same keys, limits and kinds.
  const page = await readFile(new URL("../public/offline.html", import.meta.url), "utf8");
  assert.ok(page.includes(`"${OFFLINE_NOTES_KEY}"`), "offline page uses the notes key");
  assert.ok(page.includes(`"${OFFLINE_BUSINESS_KEY}"`), "offline page uses the business key");
  assert.ok(page.includes(`var MAX = ${MAX_NOTES};`), "offline page uses the same cap");
  for (const [field, limit] of Object.entries(NOTE_LIMITS)) assert.ok(page.includes(`${field}: ${limit}`), `offline page limit for ${field}`);
  assert.ok(/value="sale"/.test(page) && /value="purchase"/.test(page) && /value="other"/.test(page));
  assert.ok(!/fetch\(|XMLHttpRequest|sendBeacon/.test(page), "the offline page never sends anything");
  console.log("PASS offline page matches the shared format and makes no network calls");

  // The service worker cache was bumped so installed apps fetch the new offline page.
  const worker = await readFile(new URL("../public/sw.js", import.meta.url), "utf8");
  assert.match(worker, /const CACHE = "threadflo-pwa-static-v3";/);
  console.log("PASS service worker cache version bumped");
}

files().catch((error) => { console.error(error); process.exit(1); });
