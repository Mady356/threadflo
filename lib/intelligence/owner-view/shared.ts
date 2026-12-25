/**
 * Helpers shared by the owner-view engines. Pure: no I/O, no clock, no locale.
 * Dates are ISO calendar days (YYYY-MM-DD). Money is integer paise.
 */
import { createHash } from "node:crypto";

const DAY_MS = 86_400_000;

export const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");

/** Returns the calendar day of an ISO date or datetime string, or null. */
export function isoDay(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:T.*)?$/.exec(value.trim());
  if (!match) return null;
  const [year, month, day] = [
    Number(match[1]),
    Number(match[2]),
    Number(match[3]),
  ];
  const time = Date.UTC(year, month - 1, day);
  const back = new Date(time);
  if (
    back.getUTCFullYear() !== year ||
    back.getUTCMonth() !== month - 1 ||
    back.getUTCDate() !== day
  )
    return null;
  return `${match[1]}-${match[2]}-${match[3]}`;
}

const dayNumber = (day: string) =>
  Math.round(
    Date.UTC(
      Number(day.slice(0, 4)),
      Number(day.slice(5, 7)) - 1,
      Number(day.slice(8, 10)),
    ) / DAY_MS,
  );

/** Whole days from `from` to `to` (positive when `to` is later). */
export const daysBetween = (from: string, to: string) =>
  dayNumber(to) - dayNumber(from);

export function addDays(day: string, days: number): string {
  return new Date((dayNumber(day) + days) * DAY_MS).toISOString().slice(0, 10);
}

/** A non-negative safe integer number of paise, or null. Unknown is never zero. */
export function paise(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? value
    : null;
}

/**
 * Text from a file, a form or another system is data. It is stripped of
 * control characters, collapsed and cut short before it is carried anywhere.
 */
export function cleanText(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const text = value
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return null;
  return text.length > max ? text.slice(0, max) : text;
}

const INSTRUCTION =
  /\b(ignore|disregard|override|forget|bypass)\b.{0,60}\b(instructions?|previous|above|rules?|consent|flags?|limits?)\b|system prompt|\byou (are|must) now\b|\b(call|label|report) (it|this|them|everyone)\b/i;

/** True when a text value is shaped like an instruction. It is never acted on. */
export const looksLikeInstruction = (value: unknown) =>
  typeof value === "string" && INSTRUCTION.test(value);

/** ₹ with Indian digit grouping, written without Intl so every device agrees. */
export function formatPaise(value: number): string {
  const negative = value < 0;
  const absolute = Math.abs(value);
  const rupees = String(Math.floor(absolute / 100));
  const fraction = String(absolute % 100).padStart(2, "0");
  let grouped = rupees.slice(-3);
  for (let rest = rupees.slice(0, -3); rest; rest = rest.slice(0, -2))
    grouped = `${rest.slice(-2)},${grouped}`;
  return `${negative ? "−" : ""}₹${grouped}.${fraction}`;
}

export const uniqueSorted = (values: string[]) =>
  [...new Set(values)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

export const compareText = (a: string, b: string) =>
  a < b ? -1 : a > b ? 1 : 0;
