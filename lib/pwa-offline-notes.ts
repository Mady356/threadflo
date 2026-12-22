/**
 * Offline notes: what staff wrote down while threadflo had no internet.
 *
 * Notes are reminders only. They are never posted, never move stock and never
 * record money. After reconnecting, staff enter each one through the normal
 * Sales or Purchase screen (with its usual stock and duplicate checks) and then
 * mark the note as entered.
 *
 * The offline page (public/offline.html) writes the same format with a small
 * inline script because it must work without the application bundle. Keep the
 * key, version and field limits in step with that page.
 */

export const OFFLINE_NOTES_KEY = "threadflo:offline-notes:v1";
/** Business last signed in on this device. An id only, never names or records. */
export const OFFLINE_BUSINESS_KEY = "threadflo:offline-business";
export const OFFLINE_NOTES_CHANGED = "threadflo:offline-notes-changed";
export const MAX_NOTES = 200;

export const NOTE_KINDS = ["sale", "purchase", "other"] as const;
export type OfflineNoteKind = (typeof NOTE_KINDS)[number];

export const NOTE_LIMITS = { item: 200, quantity: 40, amount: 40, party: 120, note: 500 } as const;

export type OfflineNote = {
  id: string;
  createdAt: string;
  kind: OfflineNoteKind;
  item: string;
  quantity: string;
  amount: string;
  party: string;
  note: string;
  /** Business signed in on this device when the note was written, or null if none was known. */
  business: string | null;
};

const text = (value: unknown, max: number) => (typeof value === "string" ? value.trim().slice(0, max) : "");

/** Accepts one stored note, or null if it is malformed. Unknown fields are dropped. */
export function normalizeNote(value: unknown): OfflineNote | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const id = text(raw.id, 80);
  const createdAt = text(raw.createdAt, 40);
  if (!id || !createdAt || Number.isNaN(Date.parse(createdAt))) return null;
  const kind = NOTE_KINDS.includes(raw.kind as OfflineNoteKind) ? (raw.kind as OfflineNoteKind) : "other";
  const note: OfflineNote = {
    id,
    createdAt,
    kind,
    item: text(raw.item, NOTE_LIMITS.item),
    quantity: text(raw.quantity, NOTE_LIMITS.quantity),
    amount: text(raw.amount, NOTE_LIMITS.amount),
    party: text(raw.party, NOTE_LIMITS.party),
    note: text(raw.note, NOTE_LIMITS.note),
    business: typeof raw.business === "string" && raw.business.trim() ? raw.business.trim().slice(0, 80) : null,
  };
  return note.item || note.note ? note : null;
}

/** Parses the stored list. Corrupt storage yields an empty list rather than an error. */
export function parseNotes(stored: string | null): OfflineNote[] {
  if (!stored) return [];
  try {
    const value = JSON.parse(stored);
    if (!Array.isArray(value)) return [];
    const seen = new Set<string>();
    const notes: OfflineNote[] = [];
    for (const entry of value) {
      const note = normalizeNote(entry);
      if (note && !seen.has(note.id)) {
        seen.add(note.id);
        notes.push(note);
      }
    }
    return notes.slice(-MAX_NOTES);
  } catch {
    return [];
  }
}

/**
 * Notes the signed-in business should see: its own, plus notes written on a
 * device where nobody had signed in yet. Another business's notes on a shared
 * device stay hidden.
 */
export function notesForBusiness(notes: OfflineNote[], business: string | null | undefined): OfflineNote[] {
  if (!business) return [];
  return notes.filter((note) => note.business === business || note.business === null)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export function removeNote(notes: OfflineNote[], id: string): OfflineNote[] {
  return notes.filter((note) => note.id !== id);
}

function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function readNotes(): OfflineNote[] {
  return parseNotes(storage()?.getItem(OFFLINE_NOTES_KEY) ?? null);
}

export function writeNotes(notes: OfflineNote[]) {
  const store = storage();
  if (!store) return;
  try {
    if (notes.length) store.setItem(OFFLINE_NOTES_KEY, JSON.stringify(notes.slice(-MAX_NOTES)));
    else store.removeItem(OFFLINE_NOTES_KEY);
    window.dispatchEvent(new Event(OFFLINE_NOTES_CHANGED));
  } catch {
    /* Storage full or disabled: the notes on screen stay as they are. */
  }
}

/** Records which business is signed in, so offline notes can be shown only to it. */
export function rememberBusiness(business: string | null | undefined) {
  const store = storage();
  if (!store || !business) return;
  try {
    if (store.getItem(OFFLINE_BUSINESS_KEY) !== business) store.setItem(OFFLINE_BUSINESS_KEY, business);
  } catch {
    /* Without storage, new notes are simply not linked to a business. */
  }
}
