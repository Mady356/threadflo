import type { VoucherDocument, VoucherLine } from "@/lib/threadflo/voucher-config";
import type { Heard, HeardItem } from "./understand";

/**
 * Speaking into an open form (docs/voice-entry.md). After each pause the model reads everything said so far and this puts
 * it into the draft that is on screen. Three rules:
 *   1. Typed beats spoken. A field or row a person changed by hand is never written again by voice.
 *   2. Voice may change what voice itself wrote, so "no, fifteen" corrects the row that said twenty.
 *   3. A row the person removed stays removed.
 * What voice wrote is remembered on the draft (h.voice_set) so the rules hold after the form is closed and opened again.
 */
const HEADER = ["supplier_name", "bill_no", "date"] as const;
type HeaderKey = (typeof HEADER)[number];
type LineMark = { i: number; name: string; qty: number; rate: number };
export type VoiceSet = { base: Partial<Record<HeaderKey, string>>; h: Partial<Record<HeaderKey, string>>; seen: string[]; lines: Record<string, LineMark> };
const text = (value: unknown) => (value === undefined || value === null ? "" : String(value));
const amount = (value: unknown) => { const n = Number(value); return Number.isFinite(n) ? n : 0; };

export function voiceSet(doc: Pick<VoucherDocument, "h">): VoiceSet {
  try { const saved = JSON.parse(text(doc.h.voice_set) || "null") as Partial<VoiceSet> | null; if (saved && typeof saved === "object") return { base: saved.base || {}, h: saved.h || {}, seen: Array.isArray(saved.seen) ? saved.seen : [], lines: saved.lines || {} }; } catch { /* A damaged note means nothing is treated as spoken. */ }
  return { base: {}, h: {}, seen: [], lines: {} };
}
const keep = (doc: VoucherDocument, set: VoiceSet) => { doc.h.voice_set = JSON.stringify(set); };

/** Still showing what voice wrote, and not yet looked at: the form paints it yellow. */
export function voiceHeard(doc: Pick<VoucherDocument, "h">, key: HeaderKey) { const set = voiceSet(doc); return set.h[key] !== undefined && set.h[key] === text(doc.h[key]) && !set.seen.includes(key); }
export function markVoiceSeen(doc: VoucherDocument, key: HeaderKey) { const set = voiceSet(doc); if (set.h[key] === undefined || set.seen.includes(key)) return; set.seen.push(key); keep(doc, set); }

export type SupplierFound = { id: string; name: string };
export type FillOptions = {
  /** Saved suppliers whose name matches what was heard. One match is offered for the person to confirm; it is never chosen for them. */
  suppliers: SupplierFound[];
  /** A new draft row for something heard, built the way the form builds its own rows. */
  line: (item: HeardItem) => VoucherLine;
};
const unresolved = (item: HeardItem) => item.quantity === null || item.rate === null || item.unclear;

/** Puts what was heard into the purchase draft. Returns what changed, for the strip to say. */
export function fillPurchase(doc: VoucherDocument, heard: Heard, options: FillOptions): { fields: number; added: number; changed: number; removed: number } {
  const set = voiceSet(doc), did = { fields: 0, added: 0, changed: 0, removed: 0 };
  const header = (key: HeaderKey, value: string | null, after?: () => void) => {
    if (!value) return;
    const now = text(doc.h[key]);
    if (set.base[key] === undefined) set.base[key] = now;
    // The date starts as today without anyone typing it, so that first value may be replaced. Any other value found is typed.
    const mine = now === "" || now === set.h[key] || (key === "date" && set.h[key] === undefined && now === set.base[key]);
    if (!mine || now === value && set.h[key] === value) return;
    doc.h[key] = value; set.h[key] = value; set.seen = set.seen.filter((k) => k !== key); doc.conf[key] = "w"; did.fields++; after?.();
  };
  header("bill_no", heard.reference);
  header("date", heard.date);
  // A supplier already chosen from the shop's list is a hand choice: voice does not replace it.
  if (!doc.h.party) header("supplier_name", heard.party_name, () => {
    const one = options.suppliers.length === 1 ? options.suppliers[0] : null;
    doc.h.supplier_guess = heard.party_name || "";
    doc.h.purchase_supplier_state = options.suppliers.length ? "uncertain" : "new";
    doc.h.purchase_supplier_candidate = one?.id || "";
    doc.h.purchase_supplier_candidate_name = one?.name || (options.suppliers.length ? "one of the saved suppliers" : "");
  });

  const byIndex = new Map(Object.entries(set.lines).map(([id, mark]) => [mark.i, id]));
  heard.items.forEach((item, i) => {
    const id = byIndex.get(i), qty = item.quantity ?? 0, rate = item.rate ?? 0;
    if (id === undefined) {
      const line = options.line(item); doc.lines.push(line); set.lines[line.id] = { i, name: line.name, qty: amount(line.qty), rate: amount(line.rate) }; did.added++; return;
    }
    const line = doc.lines.find((row) => row.id === id), mark = set.lines[id];
    if (!line) return; // The person removed it.
    if (line.name !== mark.name || amount(line.qty) !== mark.qty || amount(line.rate) !== mark.rate) return; // The person changed it.
    const heardName = line.pid ? line.name : item.description; // A row already tied to a saved item keeps that item's name.
    if (heardName === mark.name && qty === mark.qty && rate === mark.rate) return;
    line.name = heardName; line.qty = qty; line.rate = rate; if (item.unit) line.unit = item.unit;
    if (unresolved(item)) line.ocrUnresolved = true; else delete line.ocrUnresolved;
    set.lines[id] = { i, name: heardName, qty, rate }; did.changed++;
  });
  // Said, then taken back ("no, leave the dupatta"): rows voice added and nobody touched go away again.
  for (const [id, mark] of Object.entries(set.lines)) {
    if (mark.i < heard.items.length) continue;
    const at = doc.lines.findIndex((row) => row.id === id), line = doc.lines[at];
    if (line && line.name === mark.name && amount(line.qty) === mark.qty && amount(line.rate) === mark.rate) { doc.lines.splice(at, 1); did.removed++; }
    delete set.lines[id];
  }
  keep(doc, set);
  return did;
}
/** One short line for the strip, in plain words. */
export function fillSummary(did: ReturnType<typeof fillPurchase>) {
  const parts = [did.fields && `${did.fields} ${did.fields === 1 ? "detail" : "details"} filled`, did.added && `${did.added} ${did.added === 1 ? "item" : "items"} added`, did.changed && `${did.changed} changed`, did.removed && `${did.removed} removed`].filter(Boolean);
  return parts.length ? parts.join(" · ") : "Nothing new heard";
}
