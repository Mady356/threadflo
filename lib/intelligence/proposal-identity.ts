/**
 * Shared, dependency-free helpers for the order and cash capability engines
 * (RTO risk, service jobs, COD cash calendar, payment claims).
 *
 * Everything here is pure and deterministic: no clock, no locale, no network.
 */

export type Caveat = { code: string; detail: string };

/** JSON with object keys sorted, so equal content always serialises identically. */
export function stableJson(value: unknown): string {
  if (value === null || typeof value !== "object")
    return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableJson(v)}`).join(",")}}`;
}

const FNV_OFFSET = 0xcbf29ce484222325n;
const FNV_PRIME = 0x100000001b3n;
const MASK = 0xffffffffffffffffn;

/** FNV-1a 64-bit over the UTF-8 bytes of the stable JSON. Not a security hash; an identity key. */
export function digest(value: unknown): string {
  let hash = FNV_OFFSET;
  for (const byte of new TextEncoder().encode(stableJson(value))) {
    hash ^= BigInt(byte);
    hash = (hash * FNV_PRIME) & MASK;
  }
  return hash.toString(16).padStart(16, "0");
}

/**
 * A stable fingerprint names the subject (the same order, job or claim keeps it).
 * The revision changes whenever the evidence or proposal content changes.
 */
export function proposalIdentity(
  kind: string,
  subject: unknown,
  material: unknown,
) {
  return {
    fingerprint: `${kind}:${digest([kind, subject])}`,
    revision: digest([kind, subject, material]),
  };
}

const DAY_MS = 86_400_000;

/** Whole UTC day number for a `YYYY-MM-DD` or ISO timestamp string; null when invalid. */
export function dayNumber(value: string | null | undefined): number | null {
  if (typeof value !== "string") return null;
  const day = value.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const ms = Date.parse(`${day}T00:00:00Z`);
  if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== day)
    return null;
  return Math.round(ms / DAY_MS);
}

export function isoDay(day: number): string {
  return new Date(day * DAY_MS).toISOString().slice(0, 10);
}

/** Integer paise from a non-negative integer string or safe integer; null otherwise. */
export function paiseValue(
  value: string | number | null | undefined,
): bigint | null {
  if (typeof value === "number")
    return Number.isSafeInteger(value) && value >= 0 ? BigInt(value) : null;
  if (typeof value === "string" && /^\d{1,15}$/.test(value))
    return BigInt(value);
  return null;
}

/** `₹1,234.50` without locale APIs, so output is identical on every runtime. */
export function rupees(paise: bigint): string {
  const negative = paise < 0n;
  const abs = negative ? -paise : paise;
  const whole = (abs / 100n).toString();
  const fraction = (abs % 100n).toString().padStart(2, "0");
  // Indian grouping: last three digits, then pairs.
  const head = whole.slice(0, -3);
  const tail = whole.slice(-3);
  const grouped = head
    ? `${head.replace(/\B(?=(\d{2})+(?!\d))/g, ",")},${tail}`
    : tail;
  return `${negative ? "−" : ""}₹${grouped}.${fraction}`;
}

/** Nearest-rank quantile on a sorted copy. `q` in [0, 1]. */
export function quantile(values: number[], q: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.max(1, Math.ceil(q * sorted.length));
  return sorted[Math.min(sorted.length, rank) - 1];
}

/** Placeholder the staff member must fill in before sending anything. */
export const staffSlot = (what: string) => `[Staff to confirm: ${what}]`;
