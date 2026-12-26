/**
 * Small helpers shared by the INT-AGT-008 planner capabilities (fabric yield,
 * dye lots, karigar quality, materials plan, ad calendar). Pure functions only.
 */
import { createHash } from "node:crypto";

export const DAY_MS = 86_400_000;

/** Stable 16-hex-character digest of any JSON-serialisable value. */
export const hash = (value: unknown): string =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 16);

/** Source text is data: control characters removed, length bounded, never interpreted. */
export function label(value: unknown, max = 80): string {
  return (
    String(value ?? "")
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u001f\u007f]/g, " ")
      .trim()
      .slice(0, max)
  );
}

export const norm = (value: unknown): string => label(value).toLowerCase();

export const whole = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) >= 0;

/** A finite, non-negative number. */
export const amount = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0;

/** Quantities are carried as integer thousandths to avoid float drift (2.75 m → 2750). */
export const toMilli = (value: number): number => Math.round(value * 1000);
export const fromMilli = (value: number): number => value / 1000;

/** Whole days from `from` to `to` (both YYYY-MM-DD). */
export function daysBetween(from: string, to: string): number {
  return Math.round(
    (Date.parse(to + "T00:00:00Z") - Date.parse(from + "T00:00:00Z")) / DAY_MS,
  );
}

export const uniqueSorted = (values: Iterable<string>): string[] =>
  [...new Set(values)].sort();

export type PlannerCaveat = {
  code: string;
  detail: string;
  evidence: string[];
};
