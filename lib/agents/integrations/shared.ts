/**
 * Shared helpers for the integration agents (Connection Health, Books Posting).
 *
 * Pure functions only: no I/O, no clock reads, no model calls. The engines take
 * "now" from the snapshot's `observedAt`, so the same snapshot always produces
 * the same output.
 */

/** Read/propose only. Every agent output carries this, and it is always empty. */
export type AuthorizedActions = readonly [];
export const NO_AUTHORIZED_ACTIONS: AuthorizedActions = Object.freeze(
  [],
) as AuthorizedActions;

/** Who has to act on a proposal. */
export type Actor = "merchant" | "founder";

/**
 * Provider and job error strings are data. Only a short snake_case code is ever
 * carried into output; anything else (sentences, URLs, injected instructions,
 * tokens) collapses to this placeholder and is never echoed.
 */
export const UNRECOGNISED_CODE = "unrecognised_code";
const CODE_PATTERN = /^[a-z][a-z0-9_]{0,63}$/;

export function boundedCode(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "string") return UNRECOGNISED_CODE;
  return CODE_PATTERN.test(value) ? value : UNRECOGNISED_CODE;
}

/** Identifiers are echoed as evidence references, so they are bounded too. */
const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}$/;
export function boundedId(value: unknown): string | null {
  return typeof value === "string" && ID_PATTERN.test(value) ? value : null;
}

/** Parses an ISO-8601 instant. Anything unparseable is unknown (null), never "zero". */
export function parseInstant(value: unknown): number | null {
  if (typeof value !== "string" || value.length > 40) return null;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value)) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

export function isoOf(ms: number): string {
  return new Date(ms).toISOString();
}

export const MINUTE_MS = 60_000;
export const HOUR_MS = 60 * MINUTE_MS;
export const DAY_MS = 24 * HOUR_MS;

/** A non-negative finite number, else null (unknown). */
export function nonNegativeNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : null;
}

export function triBoolean(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}

export function oneOf<T extends string>(
  value: unknown,
  allowed: readonly T[],
): T | null {
  return typeof value === "string" &&
    (allowed as readonly string[]).includes(value)
    ? (value as T)
    : null;
}

/**
 * Stable 64-bit fingerprint (two FNV-1a 32-bit passes with different offsets),
 * as 16 hex characters. Not a security hash: it keys cases and revisions.
 */
export function fingerprint(
  parts: readonly (string | number | boolean | null)[],
): string {
  const text = JSON.stringify(parts);
  let a = 0x811c9dc5;
  let b = 0x01000193 ^ 0x5bd1e995;
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul(b ^ c, 0x01000193) >>> 0;
    b = (b ^ (b >>> 13)) >>> 0;
  }
  return a.toString(16).padStart(8, "0") + b.toString(16).padStart(8, "0");
}

/** Deterministic ordering helper. */
export function byKey<T>(key: (item: T) => string): (x: T, y: T) => number {
  return (x, y) => {
    const kx = key(x);
    const ky = key(y);
    return kx < ky ? -1 : kx > ky ? 1 : 0;
  };
}

export type InputIssue = { path: string; problem: string };

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
