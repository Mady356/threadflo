/**
 * Shared helpers for the online-selling capabilities (listing health, review digest, marketplace payout audit).
 * Pure and deterministic: no network, no database, no clock. Callers pass `asOf`.
 * Nothing here is registered in lib/intelligence/capabilities.ts, so nothing runs unless a caller imports it.
 */
import { createHash } from "node:crypto";

export const ONLINE_SELLING_ENABLED_BY_DEFAULT = false;

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([, item]) => item !== undefined)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, v]) => [k, canonical(v)]),
    );
  }
  return value;
}

/** Stable across key order. 24 hex characters, as the other agents use. */
export const stableHash = (value: unknown) =>
  createHash("sha256")
    .update(JSON.stringify(canonical(value)))
    .digest("hex")
    .slice(0, 24);

/** Lower case, trimmed, single spaces: the same normalisation as provider-normalizers/variant-mapping `label`. */
export const label = (value: string | null | undefined) =>
  (value ?? "").replace(/\s+/g, " ").trim().toLowerCase();

/**
 * A rupee amount written as text, to integer paise. Null when it cannot be read exactly: never a guess, never zero.
 * Accepts "1299", "1,299.50", "₹ 1,299.5", "Rs. 120", "-120.00" and "(120.00)" (accounting negative).
 */
export function paiseFromText(
  text: string | number | null | undefined,
): number | null {
  if (text === null || text === undefined) return null;
  let s = String(text).trim();
  if (!s) return null;
  let negative = false;
  if (/^\(.*\)$/.test(s)) {
    negative = true;
    s = s.slice(1, -1);
  }
  s = s.replace(/₹|rs\.?|inr/gi, "").replace(/[,\s]/g, "");
  if (s.startsWith("-")) {
    negative = !negative;
    s = s.slice(1);
  } else if (s.startsWith("+")) s = s.slice(1);
  const m = /^(\d{1,12})(?:\.(\d{1,4}))?$/.exec(s);
  if (!m) return null;
  const decimals = m[2] ?? "";
  // More precision than paise is only accepted when the extra digits are zeros.
  if (/[1-9]/.test(decimals.slice(2))) return null;
  const paise =
    Number(m[1]) * 100 + Number(decimals.slice(0, 2).padEnd(2, "0"));
  return negative ? -paise : paise;
}

/** Epoch milliseconds of an ISO date or date-time; null when it is not one. Date-only values are read as UTC. */
export function isoMs(value: string | null | undefined): number | null {
  if (
    !value ||
    !/^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/.test(
      value.trim(),
    )
  )
    return null;
  const text = value.trim().replace(" ", "T");
  const ms = Date.parse(
    /T/.test(text) && !/(Z|[+-]\d{2}:?\d{2})$/.test(text) ? text + "Z" : text,
  );
  return Number.isNaN(ms) ? null : ms;
}
export const DAY_MS = 86_400_000;

/**
 * A short piece of untrusted text that is safe to show as evidence: one line, no control characters, long digit runs,
 * e-mail addresses and links masked, and cut to `max` characters. It is data, never an instruction.
 */
export function safeSnippet(text: string, max = 80): string {
  const clean = text
    .replace(
      /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g,
      " ",
    )
    .replace(/\b[\w.+-]+@[\w-]+(\.[\w-]+)+\b/g, "[email]")
    .replace(/\b(?:https?:\/\/|www\.)\S+/gi, "[link]")
    .replace(/\+?\d[\d\s-]{5,}\d/g, "[number]")
    .replace(/[<>{}`]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return clean.length > max ? clean.slice(0, max - 1).trimEnd() + "…" : clean;
}

/** RFC 4180 CSV to rows of cells. Handles quoted cells, doubled quotes, CRLF and a leading byte-order mark. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const src = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      row.push(cell);
      cell = "";
      rows.push(row);
      row = [];
    } else cell += c;
  }
  if (cell !== "" || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((value) => value.trim() !== ""));
}

/** CSV text to one object per data row, keyed by the header exactly as the file wrote it (trimmed). */
export function csvRecords(text: string): {
  headers: string[];
  rows: Record<string, string>[];
} {
  const [head, ...body] = parseCsv(text);
  const headers = (head ?? []).map((h) => h.trim());
  return {
    headers,
    rows: body.map((cells) =>
      Object.fromEntries(headers.map((h, i) => [h, (cells[i] ?? "").trim()])),
    ),
  };
}
