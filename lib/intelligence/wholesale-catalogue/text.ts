/**
 * Small pure helpers shared by the wholesale agents (catalogue and buyer follow-up).
 * Source text (product descriptions, fact values, buyer names) is DATA: these helpers only
 * clean and redact it for display; nothing here interprets it.
 */

const CONTROL =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g;
// Indian and international phone shapes: 10+ digits, optionally grouped and prefixed.
const PHONE = /(?:\+?\d[\d\s().-]{8,}\d)/g;
const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;

export type CleanText = { text: string; redacted: boolean };

/**
 * Strip control/bidi characters, collapse whitespace, cap length and (unless told not to, e.g. for the
 * merchant's own contact line) redact phone numbers and emails.
 */
export function cleanText(
  value: unknown,
  max = 160,
  redactContacts = true,
): CleanText {
  const raw =
    typeof value === "string" ? value : value == null ? "" : String(value);
  let text = raw.replace(CONTROL, "").replace(/\s+/g, " ").trim();
  let redacted = false;
  const redact = (pattern: RegExp, label: string) => {
    text = text.replace(pattern, (match) => {
      // Short digit runs (sizes, codes like 2024) are not phone numbers.
      if (label === "[number removed]" && match.replace(/\D/g, "").length < 10)
        return match;
      redacted = true;
      return label;
    });
  };
  if (redactContacts) {
    redact(EMAIL, "[email removed]");
    redact(PHONE, "[number removed]");
  }
  if (text.length > max) text = `${text.slice(0, max - 1).trimEnd()}…`;
  return { text, redacted };
}

/**
 * A person or business name fit for a greeting: letters, spaces and simple punctuation, at most five words.
 * Anything else (sentences, numbers, links, injected instructions) returns null so callers fall back.
 */
export function greetingName(value: unknown): string | null {
  const { text, redacted } = cleanText(value, 60);
  if (!text || redacted || text.split(" ").length > 5) return null;
  return /^[\p{L}\p{M}][\p{L}\p{M} .'&()-]*$/u.test(text) ? text : null;
}

/** True when the text still contains something that looks like a phone number or email. */
export function containsContactDetail(value: string) {
  return (
    new RegExp(EMAIL.source).test(value) ||
    [...value.matchAll(PHONE)].some((m) => m[0].replace(/\D/g, "").length >= 10)
  );
}

const rupees = new Intl.NumberFormat("en-IN", {
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

/** Integer paise → "₹1,23,456" (or "₹1,234.50"). */
export function formatPaise(paise: number) {
  const sign = paise < 0 ? "−" : "";
  return `${sign}₹${rupees.format(Math.abs(paise) / 100)}`;
}

export function isMoney(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

export const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function isIsoDate(value: unknown): value is string {
  return (
    typeof value === "string" &&
    ISO_DATE.test(value) &&
    !Number.isNaN(Date.parse(`${value}T00:00:00Z`))
  );
}

export function daysBetween(from: string, to: string) {
  return Math.round(
    (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) /
      86_400_000,
  );
}

export function addDays(date: string, days: number) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000)
    .toISOString()
    .slice(0, 10);
}

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];
/** "2026-12-05" → "5 Dec 2026" (Indian day-month order). */
export function formatDate(date: string) {
  const [y, m, d] = date.split("-").map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

/** Deterministic key order so hashes and JSON output are stable. */
export function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

/** FNV-1a 32-bit, hex. Pure and dependency-free; used for fingerprints and revisions, not security. */
export function hash(value: unknown) {
  const input = typeof value === "string" ? value : stableStringify(value);
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}
