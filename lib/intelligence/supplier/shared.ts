/**
 * Shared helpers for the supplier capabilities (build-for-review, INT-AGT-008).
 *
 * Every engine here is a pure function over a snapshot the caller supplies. Nothing
 * reads a database, writes, sends or calls the network, and every result carries
 * `authorizedActions: []`. Text that came from a supplier document is data: it is
 * shortened before it is quoted and never changes what a check concludes.
 */
import { createHash } from "node:crypto";

export type Caveat = { code: string; detail: string };
export type NoActions = [];
export const NO_ACTIONS: NoActions = [];

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return Object.fromEntries(entries.map(([k, v]) => [k, canonical(v)]));
  }
  return value;
}

export function stableHash(value: unknown): string {
  return createHash("sha256")
    .update(JSON.stringify(canonical(value)))
    .digest("hex");
}

/** Identity of a case: the same subject always gets the same fingerprint. */
export const fingerprint = (namespace: string, key: unknown) =>
  stableHash([namespace, key]).slice(0, 16);

/** Identity of the evidence: changes when what the engine concluded changes. */
export const revision = (body: unknown) => stableHash(body).slice(0, 16);

// eslint-disable-next-line no-control-regex
const controlCharacters = /[\u0000-\u001f\u007f]/g;

/** A short, single-line quotation of untrusted text. */
export function quote(text: string | null | undefined, max = 60): string {
  const clean = String(text ?? "")
    .replace(controlCharacters, " ")
    .replace(/\s+/g, " ")
    .trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

/** Lower-case, punctuation-free key for exact comparison of names and codes. */
export function normaliseName(text: string | null | undefined): string {
  return String(text ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
}

export function isIsoDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    return false;
  const time = Date.parse(`${value}T00:00:00Z`);
  return (
    Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value
  );
}

/** Whole days since the epoch for a valid ISO date (UTC, no locale). */
export const dayNumber = (date: string) =>
  Math.round(Date.parse(`${date}T00:00:00Z`) / 86_400_000);

/** b − a in whole days. */
export const daysBetween = (a: string, b: string) =>
  dayNumber(b) - dayNumber(a);

export const addDays = (date: string, days: number) =>
  new Date((dayNumber(date) + days) * 86_400_000).toISOString().slice(0, 10);

export const isPaise = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value);

/** Rupees as extracted (a decimal number) to integer paise. null stays null. */
export function rupeesToPaise(value: number | null | undefined): number | null {
  if (value === null || value === undefined || !Number.isFinite(value))
    return null;
  const paise = Math.round(value * 100);
  return Number.isSafeInteger(paise) ? paise : null;
}

/** "₹1234.50" without locale-dependent grouping. */
export function formatPaise(paise: number): string {
  const sign = paise < 0 ? "-" : "";
  const abs = Math.abs(paise);
  return `${sign}₹${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

/** Basis points (1% = 100) of part/whole, rounded half up; null when whole is 0. */
export const basisPoints = (part: number, whole: number) =>
  whole === 0 ? null : Math.round((part * 10_000) / whole);

export const formatBps = (bps: number) => {
  const sign = bps < 0 ? "-" : "";
  const abs = Math.abs(bps);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}%`;
};

const UNIT_WORDS: Record<string, string> = {
  m: "metre",
  mtr: "metre",
  mtrs: "metre",
  mt: "metre",
  meter: "metre",
  meters: "metre",
  metre: "metre",
  metres: "metre",
  pc: "piece",
  pcs: "piece",
  piece: "piece",
  pieces: "piece",
  nos: "piece",
  no: "piece",
  each: "piece",
  ea: "piece",
  pce: "piece",
  dozen: "dozen",
  doz: "dozen",
  dz: "dozen",
  dzn: "dozen",
  kg: "kg",
  kgs: "kg",
  kilogram: "kg",
  kilograms: "kg",
  g: "gram",
  gm: "gram",
  gms: "gram",
  gram: "gram",
  grams: "gram",
  yd: "yard",
  yds: "yard",
  yard: "yard",
  yards: "yard",
  gaj: "yard",
  set: "set",
  sets: "set",
  box: "box",
  boxes: "box",
  pack: "pack",
  packs: "pack",
  pkt: "pack",
  bundle: "bundle",
  bundles: "bundle",
  roll: "roll",
  rolls: "roll",
  than: "than",
  thaan: "than",
};

/** Units whose size is not fixed: a per-piece price needs a stated pack size. */
export const PACK_UNITS = new Set(["dozen", "set", "box", "pack", "bundle"]);

/** Canonical unit, or null when the unit is missing or not recognised. */
export function normaliseUnit(unit: string | null | undefined): string | null {
  const key = String(unit ?? "")
    .toLowerCase()
    .replace(/^(per|\/)\s*/, "")
    .replace(/[^a-z]/g, "");
  return Object.hasOwn(UNIT_WORDS, key) ? UNIT_WORDS[key] : null;
}
