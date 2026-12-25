/**
 * Small helpers shared by the INT-AGT-008 shop-floor capabilities (approval and
 * consignment tracker, day-close check, stock-count planner). Pure functions only:
 * nothing here reads a database, writes a record or calls the network.
 */
import { createHash } from "node:crypto";
import {
  businessDateAt,
  isCalendarDate,
} from "../../threadflo/business-calendar";

export const DAY_MS = 86_400_000;

/** Stable 16-hex-character digest of any JSON-serialisable value. */
export const hash = (value: unknown): string =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 16);

/** Source text is data: control characters removed, length bounded, never interpreted. */
export function label(value: unknown, max = 60): string {
  return (
    String(value ?? "")
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u001f\u007f]/g, " ")
      .trim()
      .slice(0, max)
  );
}

/**
 * A code (item, piece, bill, staff id) as it may be echoed in a result: only
 * letters, digits and `-_./#` survive, so a "code" cannot carry a sentence.
 */
export function code(value: unknown, max = 40): string {
  return label(value, 200)
    .replace(/[^\p{L}\p{N}\-_./#]/gu, "")
    .slice(0, max);
}

/** A non-negative safe integer (pieces, paise). */
export const whole = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) >= 0;

/** Whole days from `from` to `to` (both YYYY-MM-DD). */
export function daysBetween(from: string, to: string): number {
  return Math.round(
    (Date.parse(to + "T00:00:00Z") - Date.parse(from + "T00:00:00Z")) / DAY_MS,
  );
}

/**
 * The business date of a stored value, or `null` when it is neither a calendar
 * date nor a parseable instant. Unlike `businessDateOf`, a malformed value is
 * never guessed from its first ten characters.
 */
export function businessDate(
  value: unknown,
  timeZone?: string | null,
): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  if (isCalendarDate(value)) return value;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const instant = new Date(value);
  return Number.isNaN(instant.getTime())
    ? null
    : businessDateAt(instant, timeZone);
}

/** Paise as a rupee figure without locale-dependent formatting: 123450 → "Rs 1234.50". */
export function rupees(paise: number): string {
  const sign = paise < 0 ? "-" : "";
  const abs = Math.abs(paise);
  return `${sign}Rs ${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

export const uniqueSorted = (values: Iterable<string>): string[] =>
  [...new Set(values)].sort();

export type ShopFloorCaveat = {
  /** `source_missing`, `source_conflict`, `unverified`, … or a capability-specific code. */
  code: string;
  detail: string;
  /** Record ids the caveat is about. */
  evidence: string[];
};

export const caveat = (
  code: string,
  detail: string,
  evidence: string[] = [],
): ShopFloorCaveat => ({ code, detail, evidence });
